import { strFromU8, unzipSync } from 'fflate';
import readXlsxFile from 'read-excel-file/universal-single-thread';
import { decodeCsvBytes, parseCsv } from './importParser';

export type SupportedSourceType =
  | 'OUTLOOK_TEXT'
  | 'FILE_XLSX'
  | 'FILE_XLS'
  | 'FILE_CSV'
  | 'FILE_PDF'
  | 'FILE_DOCX'
  | 'FILE_DOC'
  | 'FILE_TXT'
  | 'FILE_EML'
  | 'FILE_MSG';

export interface LoadedSheetMatrix {
  name: string;
  matrix: unknown[][];
}

export interface ExtractedAttachment {
  filename: string;
  content: Uint8Array;
}

export interface ExtractedFileContent {
  fileName: string;
  sourceType: SupportedSourceType;
  sheets: LoadedSheetMatrix[];
  text: string;
  subject?: string;
  attachments: ExtractedAttachment[];
  warnings: string[];
}

const normalizeXlsxCell = (value: unknown): unknown => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return value;
};

const decodeHtmlEntities = (html: string): string =>
  html
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));

const htmlToPlainText = (html: string): string => {
  const withBreaks = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(tr|p|div|li|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(withBreaks)
    .split('\n')
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
};

const htmlToTables = (html: string): LoadedSheetMatrix[] => {
  const sheets: LoadedSheetMatrix[] = [];
  const tableMatches = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  tableMatches.forEach((tbl, tIdx) => {
    const rows = [...tbl[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(tr =>
      [...tr[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)].map(cell =>
        decodeHtmlEntities(cell[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
      )
    ).filter(r => r.some(Boolean));
    if (rows.length >= 2) {
      sheets.push({ name: `Tabla HTML ${tIdx + 1}`, matrix: rows });
    }
  });
  return sheets;
};

const xmlSpreadsheetToSheets = (xml: string): LoadedSheetMatrix[] => {
  const sheets: LoadedSheetMatrix[] = [];
  const wsMatches = [...xml.matchAll(/<(?:ss:)?Worksheet\b[^>]*ss:Name="([^"]*)"[^>]*>([\s\S]*?)<\/(?:ss:)?Worksheet>/gi)];
  const blocks = wsMatches.length > 0
    ? wsMatches.map((m, i) => ({ name: decodeHtmlEntities(m[1]) || `Hoja ${i + 1}`, body: m[2] }))
    : [{ name: 'Hoja 1', body: xml }];

  for (const blk of blocks) {
    const rows = [...blk.body.matchAll(/<(?:ss:)?Row\b[^>]*>([\s\S]*?)<\/(?:ss:)?Row>/gi)].map(rm => {
      const cells = [...rm[1].matchAll(/<(?:ss:)?Cell\b[^>]*>([\s\S]*?)<\/(?:ss:)?Cell>/gi)];
      return cells.map(cm => {
        const dm = /<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/i.exec(cm[1]);
        return dm ? decodeHtmlEntities(dm[1]).trim() : '';
      });
    }).filter(r => r.some(Boolean));
    if (rows.length > 0) sheets.push({ name: blk.name, matrix: rows });
  }
  return sheets;
};

const decodeRkNumber = (rk: number): number => {
  const isInt = (rk & 0x02) !== 0;
  const div100 = (rk & 0x01) !== 0;
  let value = 0;
  if (isInt) {
    value = rk >> 2;
  } else {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(4, rk & 0xfffffffc, true);
    view.setUint32(0, 0, true);
    value = view.getFloat64(0, true);
  }
  return div100 ? value / 100 : value;
};

interface BiffRecord {
  opcode: number;
  data: Uint8Array;
  offset: number;
}

const iterBiffRecords = (buf: Uint8Array, startOffset = 0): BiffRecord[] => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: BiffRecord[] = [];
  let pos = startOffset;
  while (pos + 4 <= buf.length) {
    const opcode = view.getUint16(pos, true);
    const len = view.getUint16(pos + 2, true);
    pos += 4;
    if (pos + len > buf.length) break;
    out.push({ opcode, data: buf.subarray(pos, pos + len), offset: pos - 4 });
    pos += len;
  }
  return out;
};

const readBiffString = (
  chunks: Uint8Array[],
  state: { chunkIdx: number; pos: number },
  charCount: number,
  initialFlags: number,
  bytesPerRun = 0
): string => {
  let isUtf16 = (initialFlags & 0x01) !== 0;
  const hasAsian = (initialFlags & 0x04) !== 0;
  const hasRichText = (initialFlags & 0x08) !== 0;

  let runsCount = 0;
  let extSize = 0;

  const ensureBytes = (needed: number) => {
    while (state.chunkIdx < chunks.length && state.pos >= chunks[state.chunkIdx].length) {
      state.chunkIdx++;
      state.pos = 0;
    }
    return state.chunkIdx < chunks.length && state.pos + needed <= chunks[state.chunkIdx].length;
  };

  const readUint16 = (): number => {
    if (!ensureBytes(2)) return 0;
    const c = chunks[state.chunkIdx];
    const v = c[state.pos] | (c[state.pos + 1] << 8);
    state.pos += 2;
    return v;
  };

  const readInt32 = (): number => {
    if (!ensureBytes(4)) return 0;
    const c = chunks[state.chunkIdx];
    const v = c[state.pos] | (c[state.pos + 1] << 8) | (c[state.pos + 2] << 16) | (c[state.pos + 3] << 24);
    state.pos += 4;
    return v;
  };

  if (hasRichText) runsCount = readUint16();
  if (hasAsian) extSize = readInt32();

  let chars = '';
  let remaining = charCount;
  while (remaining > 0 && state.chunkIdx < chunks.length) {
    const chunk = chunks[state.chunkIdx];
    if (state.pos >= chunk.length) {
      state.chunkIdx++;
      state.pos = 0;
      if (state.chunkIdx < chunks.length && chunks[state.chunkIdx].length > 0) {
        // Primer byte de CONTINUE es el nuevo bit de codificación (UTF-16 o comprimido)
        isUtf16 = (chunks[state.chunkIdx][0] & 0x01) !== 0;
        state.pos = 1;
      }
      continue;
    }
    const step = isUtf16 ? 2 : 1;
    const availChars = Math.floor((chunk.length - state.pos) / step);
    const take = Math.min(remaining, availChars);
    if (take <= 0) {
      state.pos = chunk.length;
      continue;
    }
    if (isUtf16) {
      const slice = chunk.subarray(state.pos, state.pos + take * 2);
      chars += new TextDecoder('utf-16le').decode(slice);
    } else {
      for (let i = 0; i < take; i++) {
        chars += String.fromCharCode(chunk[state.pos + i]);
      }
    }
    state.pos += take * step;
    remaining -= take;
  }

  let extraSkip = (runsCount * (bytesPerRun || 4)) + extSize;
  while (extraSkip > 0 && state.chunkIdx < chunks.length) {
    const avail = chunks[state.chunkIdx].length - state.pos;
    if (extraSkip <= avail) {
      state.pos += extraSkip;
      extraSkip = 0;
    } else {
      extraSkip -= avail;
      state.chunkIdx++;
      state.pos = 0;
    }
  }

  return chars;
};

/** Lector BIFF8 nativo sobre contenedor CFB para archivos `.xls` binarios reales. */
export const parseBiff8Xls = async (buffer: ArrayBuffer): Promise<LoadedSheetMatrix[]> => {
  const { default: CFB } = await import('cfb');
  const container = CFB.read(new Uint8Array(buffer), { type: 'array' });
  const entry = CFB.find(container, '/Workbook') ?? CFB.find(container, '/Book');
  if (!entry || !entry.content) {
    throw new Error('No se encontró el flujo Workbook dentro del archivo .xls.');
  }
  const stream = entry.content instanceof Uint8Array
    ? entry.content
    : new Uint8Array(entry.content as number[]);

  const records = iterBiffRecords(stream, 0);
  const boundSheets: { offset: number; name: string }[] = [];
  const sst: string[] = [];

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.opcode === 0x000a) break; // EOF de Workbook Globals
    if (rec.opcode === 0x0085 && rec.data.length >= 8) {
      const view = new DataView(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength);
      const bofOffset = view.getUint32(0, true);
      const cch = rec.data[6];
      const flags = rec.data[7];
      const isUtf16 = (flags & 0x01) !== 0;
      const rawName = rec.data.subarray(8, 8 + cch * (isUtf16 ? 2 : 1));
      const name = isUtf16
        ? new TextDecoder('utf-16le').decode(rawName)
        : new TextDecoder('windows-1252').decode(rawName);
      boundSheets.push({ offset: bofOffset, name: name.trim() || `Hoja ${boundSheets.length + 1}` });
    } else if (rec.opcode === 0x00fc && rec.data.length >= 8) {
      const view = new DataView(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength);
      const uniqueCount = view.getUint32(4, true);
      const chunks: Uint8Array[] = [rec.data.subarray(8)];
      while (i + 1 < records.length && records[i + 1].opcode === 0x003c) {
        i++;
        chunks.push(records[i].data);
      }
      const state = { chunkIdx: 0, pos: 0 };
      for (let s = 0; s < uniqueCount; s++) {
        while (state.chunkIdx < chunks.length && state.pos >= chunks[state.chunkIdx].length) {
          state.chunkIdx++;
          state.pos = 0;
        }
        if (state.chunkIdx >= chunks.length) break;
        const cChunk = chunks[state.chunkIdx];
        if (state.pos + 3 > cChunk.length) break;
        const cch = cChunk[state.pos] | (cChunk[state.pos + 1] << 8);
        const flags = cChunk[state.pos + 2];
        state.pos += 3;
        sst.push(readBiffString(chunks, state, cch, flags, 4));
      }
    }
  }

  const parseSheetAt = (startOffset: number): unknown[][] => {
    const sheetRecs = iterBiffRecords(stream, startOffset);
    const cells = new Map<number, Map<number, unknown>>();
    let maxRow = -1;
    let maxCol = -1;

    const put = (r: number, c: number, val: unknown) => {
      if (r < 0 || c < 0 || val === '' || val === undefined || val === null) return;
      if (!cells.has(r)) cells.set(r, new Map());
      cells.get(r)!.set(c, val);
      if (r > maxRow) maxRow = r;
      if (c > maxCol) maxCol = c;
    };

    for (let i = 0; i < sheetRecs.length; i++) {
      const rec = sheetRecs[i];
      if (i > 0 && (rec.opcode === 0x000a || rec.opcode === 0x0809)) break;
      const d = rec.data;
      if (d.length < 4) continue;
      const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const row = view.getUint16(0, true);
      const col = view.getUint16(2, true);

      if (rec.opcode === 0x00fd && d.length >= 10) {
        // LABELSST
        const idx = view.getUint32(6, true);
        put(row, col, sst[idx] ?? '');
      } else if (rec.opcode === 0x0204 && d.length >= 8) {
        // LABEL
        const cch = view.getUint16(6, true);
        const flags = d.length > 8 ? d[8] : 0;
        const isUtf16 = (flags & 0x01) !== 0;
        const slice = d.subarray(9, 9 + cch * (isUtf16 ? 2 : 1));
        const val = isUtf16 ? new TextDecoder('utf-16le').decode(slice) : new TextDecoder('windows-1252').decode(slice);
        put(row, col, val.trim());
      } else if (rec.opcode === 0x0203 && d.length >= 14) {
        // NUMBER
        put(row, col, view.getFloat64(6, true));
      } else if (rec.opcode === 0x027e && d.length >= 10) {
        // RK
        put(row, col, decodeRkNumber(view.getInt32(6, true)));
      } else if (rec.opcode === 0x00bd && d.length >= 6) {
        // MULRK
        const firstCol = col;
        const lastCol = view.getUint16(d.length - 2, true);
        let pos = 4;
        for (let c = firstCol; c <= lastCol && pos + 6 <= d.length - 2; c++) {
          put(row, c, decodeRkNumber(view.getInt32(pos + 2, true)));
          pos += 6;
        }
      }
    }

    if (maxRow < 0) return [];
    const matrix: unknown[][] = [];
    for (let r = 0; r <= maxRow; r++) {
      const rowMap = cells.get(r);
      if (!rowMap) {
        matrix.push([]);
        continue;
      }
      const line: unknown[] = Array.from({ length: maxCol + 1 }, (_, c) => rowMap.get(c) ?? '');
      matrix.push(line);
    }
    return matrix;
  };

  if (boundSheets.length === 0) return [];
  return boundSheets
    .map(bs => ({ name: bs.name, matrix: parseSheetAt(bs.offset) }))
    .filter(s => s.matrix.length > 0);
};

const extractDocxContent = (buffer: ArrayBuffer): { sheets: LoadedSheetMatrix[]; text: string } => {
  const unzipped = unzipSync(new Uint8Array(buffer));
  const docXmlBytes = unzipped['word/document.xml'];
  if (!docXmlBytes) throw new Error('Archivo .docx inválido (falta word/document.xml).');
  const xml = strFromU8(docXmlBytes);

  const sheets: LoadedSheetMatrix[] = [];
  const tableMatches = [...xml.matchAll(/<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>/g)];
  tableMatches.forEach((tbl, idx) => {
    const rows = [...tbl[1].matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(tr =>
      [...tr[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(tc =>
        decodeHtmlEntities(tc[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
      )
    ).filter(r => r.some(Boolean));
    if (rows.length >= 2) sheets.push({ name: `Tabla Word ${idx + 1}`, matrix: rows });
  });

  const paragraphs = [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)]
    .map(p =>
      decodeHtmlEntities(
        p[1]
          .replace(/<w:tab\s*\/>/g, '  ')
          .replace(/<w:br\s*\/>/g, '\n')
          .replace(/<[^>]+>/g, '')
      ).trim()
    )
    .filter(Boolean);

  return { sheets, text: paragraphs.join('\n') };
};

const stripRtfControls = (rtf: string): string =>
  rtf
    .replace(/\{\\\*(?:[^{}]|\{[^{}]*\})*\}/g, ' ')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '  ')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => {
      try {
        return new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(hex, 16)]));
      } catch {
        return '';
      }
    })
    .replace(/\\u(-?\d+)\??/g, (_, code) => {
      const n = Number(code);
      return String.fromCharCode(n < 0 ? n + 65536 : n);
    })
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .split('\n')
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

const isOle2Container = (bytes: Uint8Array): boolean =>
  bytes.length >= 8 &&
  bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
  bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;

const extractBinaryDocText = (rawBytes: Uint8Array): string => {
  const normalized = new TextDecoder('windows-1252').decode(rawBytes)
    .replace(/\u0007+/g, '  ')
    .replace(/[\r\u000b\f]+/g, '\n');

  const lines = normalized
    .split('\n')
    .map(line => line.replace(/[\x00-\x08\x0e-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(line =>
      line.length >= 4 &&
      /[A-Za-zÁÉÍÓÚÑáéíóúñ0-9]/.test(line) &&
      !/^(Root Entry|WordDocument|1Table|0Table|SummaryInformation|Microsoft Word|Normal\.dotm?)$/i.test(line)
    );

  // Deduplicar líneas consecutivas repetidas y priorizar contenido útil
  const uniqueLines: string[] = [];
  for (const line of lines) {
    if (uniqueLines[uniqueLines.length - 1] !== line) uniqueLines.push(line);
  }
  return uniqueLines.join('\n');
};

const extractLegacyDocContent = async (
  buffer: ArrayBuffer
): Promise<{ sheets: LoadedSheetMatrix[]; text: string; warnings: string[] }> => {
  const bytes = new Uint8Array(buffer);
  const warnings: string[] = [];
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).trimStart();
  const lowerHead = head.toLowerCase();

  if (lowerHead.startsWith('<html') || lowerHead.startsWith('<!doctype') || lowerHead.includes('<table')) {
    const html = decodeCsvBytes(buffer);
    return { sheets: htmlToTables(html), text: htmlToPlainText(html), warnings };
  }

  if (lowerHead.startsWith('{\\rtf')) {
    const rawRtf = new TextDecoder('latin1').decode(bytes);
    return { sheets: [], text: stripRtfControls(rawRtf), warnings };
  }

  if (lowerHead.startsWith('<?xml') || lowerHead.includes('<w:worddocument')) {
    const xml = decodeCsvBytes(buffer);
    const paragraphs = [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)]
      .map(p => decodeHtmlEntities(p[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return { sheets: [], text: paragraphs.join('\n'), warnings };
  }

  if (isOle2Container(bytes)) {
    try {
      const { default: CFB } = await import('cfb');
      const container = CFB.read(bytes, { type: 'array' });
      const wordDoc = CFB.find(container, '/WordDocument') ?? CFB.find(container, 'WordDocument');
      const streamBytes = wordDoc?.content
        ? (wordDoc.content instanceof Uint8Array ? wordDoc.content : new Uint8Array(wordDoc.content as number[]))
        : bytes;
      const text = extractBinaryDocText(streamBytes);
      if (!text) {
        warnings.push('No se encontró texto legible en el documento .doc binario; considera guardarlo como .docx.');
      }
      return { sheets: [], text, warnings };
    } catch {
      const text = extractBinaryDocText(bytes);
      warnings.push('Extracción heurística aplicada sobre .doc binario.');
      return { sheets: [], text, warnings };
    }
  }

  const text = decodeCsvBytes(buffer).trim();
  return { sheets: [], text, warnings };
};

const extractPdfText = async (buffer: ArrayBuffer): Promise<string> => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
    const workerModule = await import('pdfjs-dist/legacy/build/pdf.worker.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
  }
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const pagesText: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; str: string }[]>();

    for (const item of content.items) {
      if (!('str' in item) || !item.str) continue;
      const transform = item.transform as number[];
      const x = transform?.[4] ?? 0;
      const y = Math.round((transform?.[5] ?? 0) / 3) * 3;
      const bucket = rows.get(y) ?? [];
      bucket.push({ x, str: item.str });
      rows.set(y, bucket);
    }

    const sortedYs = [...rows.keys()].sort((a, b) => b - a);
    const lines = sortedYs.map(y =>
      rows.get(y)!
        .sort((a, b) => a.x - b.x)
        .map(it => it.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    ).filter(Boolean);

    pagesText.push(lines.join('\n'));
  }
  return pagesText.join('\n');
};

const decodeQuotedPrintableBytes = (input: string): Uint8Array => {
  const cleaned = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(bytes);
};

const decodeBase64Bytes = (input: string): Uint8Array => {
  const b64 = input.replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const decodeMimeWord = (header: string): string =>
  header.replace(/=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi, (_, charset: string, enc: string, text: string) => {
    try {
      const bytes = enc.toUpperCase() === 'B' ? decodeBase64Bytes(text) : decodeQuotedPrintableBytes(text.replace(/_/g, ' '));
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return text;
    }
  });

const parseMimeHeaders = (rawHeaders: string): Record<string, string> => {
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, ' ');
  const headers: Record<string, string> = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    headers[key] = decodeMimeWord(line.slice(idx + 1).trim());
  }
  return headers;
};

const extractEmlContent = (raw: string): { subject?: string; text: string; attachments: ExtractedAttachment[] } => {
  const plainTexts: string[] = [];
  const htmlTexts: string[] = [];
  const attachments: ExtractedAttachment[] = [];

  const splitHeaderBody = (block: string) => {
    const m = /\r?\n\r?\n/.exec(block);
    if (!m) return { hdrs: {}, body: block };
    return {
      hdrs: parseMimeHeaders(block.slice(0, m.index)),
      body: block.slice(m.index + m[0].length),
    };
  };

  const walkPart = (part: string) => {
    const { hdrs, body } = splitHeaderBody(part);
    const ct = hdrs['content-type'] ?? 'text/plain; charset=utf-8';
    const cte = (hdrs['content-transfer-encoding'] ?? '').toLowerCase();
    const cd = hdrs['content-disposition'] ?? '';

    const boundaryMatch = /boundary="?([^";\s]+)"?/i.exec(ct);
    if (boundaryMatch) {
      const boundary = `--${boundaryMatch[1]}`;
      const segments = body.split(boundary);
      for (const seg of segments) {
        const trimmed = seg.trim();
        if (!trimmed || trimmed.startsWith('--')) continue;
        walkPart(trimmed.replace(/^\r?\n/, ''));
      }
      return;
    }

    const filenameMatch = /filename="?([^";\r\n]+)"?/i.exec(cd) ?? /name="?([^";\r\n]+)"?/i.exec(ct);
    const filename = filenameMatch?.[1]?.trim();

    let decodedBytes: Uint8Array;
    if (cte.includes('base64')) {
      decodedBytes = decodeBase64Bytes(body);
    } else if (cte.includes('quoted-printable')) {
      decodedBytes = decodeQuotedPrintableBytes(body);
    } else {
      decodedBytes = new TextEncoder().encode(body);
    }

    if (filename && /\.(xlsx|xls|csv|pdf|docx|doc|txt|eml|msg)$/i.test(filename)) {
      attachments.push({ filename, content: decodedBytes });
      return;
    }

    const charsetMatch = /charset="?([^";\s]+)"?/i.exec(ct);
    const charset = charsetMatch?.[1] ?? 'utf-8';
    let decodedStr: string;
    try {
      decodedStr = new TextDecoder(charset).decode(decodedBytes);
    } catch {
      decodedStr = decodeCsvBytes(decodedBytes.buffer as ArrayBuffer);
    }

    if (ct.toLowerCase().includes('text/html')) {
      htmlTexts.push(htmlToPlainText(decodedStr));
    } else if (ct.toLowerCase().includes('text/plain') || !ct.toLowerCase().includes('application/')) {
      plainTexts.push(decodedStr.trim());
    }
  };

  const root = splitHeaderBody(raw);
  walkPart(raw);
  const text = plainTexts.filter(Boolean).join('\n') || htmlTexts.filter(Boolean).join('\n');
  return { subject: root.hdrs.subject, text, attachments };
};

/** Extrae matrices, texto plano y archivos adjuntos desde XLSX, XLS, CSV, PDF, DOCX, TXT, EML o MSG. */
export const extractFileContent = async (fileName: string, buffer: ArrayBuffer): Promise<ExtractedFileContent> => {
  const lower = fileName.toLowerCase();
  const warnings: string[] = [];

  if (lower.endsWith('.xlsx')) {
    const parsedSheets = await readXlsxFile(new Uint8Array(buffer));
    const sheets = parsedSheets
      .filter(s => s.data.length > 0)
      .map((s, idx) => ({
        name: s.sheet || `Hoja ${idx + 1}`,
        matrix: s.data.map(r => r.map(normalizeXlsxCell)),
      }));
    return { fileName, sourceType: 'FILE_XLSX', sheets, text: '', attachments: [], warnings };
  }

  if (lower.endsWith('.xls')) {
    const head = new TextDecoder('latin1').decode(new Uint8Array(buffer.slice(0, 512))).trim().toLowerCase();
    if (head.startsWith('<html') || head.startsWith('<!doctype') || head.startsWith('<table')) {
      const html = decodeCsvBytes(buffer);
      const sheets = htmlToTables(html);
      return { fileName, sourceType: 'FILE_XLS', sheets, text: htmlToPlainText(html), attachments: [], warnings };
    }
    if (head.startsWith('<?xml') || head.includes('<workbook')) {
      const xml = decodeCsvBytes(buffer);
      const sheets = xmlSpreadsheetToSheets(xml);
      return { fileName, sourceType: 'FILE_XLS', sheets, text: '', attachments: [], warnings };
    }
    const sheets = await parseBiff8Xls(buffer);
    return { fileName, sourceType: 'FILE_XLS', sheets, text: '', attachments: [], warnings };
  }

  if (lower.endsWith('.csv')) {
    const text = decodeCsvBytes(buffer);
    return {
      fileName,
      sourceType: 'FILE_CSV',
      sheets: [{ name: fileName, matrix: parseCsv(text) }],
      text,
      attachments: [],
      warnings,
    };
  }

  if (lower.endsWith('.txt')) {
    const text = decodeCsvBytes(buffer);
    const looksTabular = text.split('\n').slice(0, 6).filter(l => (l.match(/[;\t|]/g)?.length ?? 0) >= 2).length >= 2 && !/\brut\s*:/i.test(text);
    return {
      fileName,
      sourceType: 'FILE_TXT',
      sheets: looksTabular ? [{ name: fileName, matrix: parseCsv(text) }] : [],
      text,
      attachments: [],
      warnings,
    };
  }

  if (lower.endsWith('.docx')) {
    const { sheets, text } = extractDocxContent(buffer);
    return { fileName, sourceType: 'FILE_DOCX', sheets, text, attachments: [], warnings };
  }

  if (lower.endsWith('.doc')) {
    const { sheets, text, warnings: docWarnings } = await extractLegacyDocContent(buffer);
    return {
      fileName,
      sourceType: 'FILE_DOC',
      sheets,
      text,
      attachments: [],
      warnings: [...warnings, ...docWarnings],
    };
  }

  if (lower.endsWith('.pdf')) {
    const text = await extractPdfText(buffer);
    return { fileName, sourceType: 'FILE_PDF', sheets: [], text, attachments: [], warnings };
  }

  if (lower.endsWith('.eml')) {
    const raw = decodeCsvBytes(buffer);
    const { subject, text, attachments } = extractEmlContent(raw);
    return { fileName, sourceType: 'FILE_EML', sheets: [], text, subject, attachments, warnings };
  }

  if (lower.endsWith('.msg')) {
    const { default: CFB } = await import('cfb');
    const container = CFB.read(new Uint8Array(buffer), { type: 'array' });
    const toU8 = (content: unknown): Uint8Array =>
      content instanceof Uint8Array ? content : new Uint8Array(content as number[]);
    const readMapiStr = (basePath: string): string => {
      const u16Entry = CFB.find(container, `${basePath}001F`);
      if (u16Entry?.content) {
        return new TextDecoder('utf-16le').decode(toU8(u16Entry.content)).replace(/\0+$/g, '').trim();
      }
      const ansiEntry = CFB.find(container, `${basePath}001E`);
      if (ansiEntry?.content) {
        return new TextDecoder('windows-1252').decode(toU8(ansiEntry.content)).replace(/\0+$/g, '').trim();
      }
      return '';
    };

    const subject = readMapiStr('/__substg1.0_0037') || undefined;
    const plainBody = readMapiStr('/__substg1.0_1000');
    const htmlEntry = CFB.find(container, '/__substg1.0_10130102');
    const htmlStr = htmlEntry?.content
      ? decodeCsvBytes(toU8(htmlEntry.content).slice().buffer)
      : readMapiStr('/__substg1.0_1013');
    const text = plainBody || (htmlStr ? htmlToPlainText(htmlStr) : '');

    // Adjuntos almacenados en sub-almacenamientos __attach_version1.0_#XXXXXXXX
    const attachDirs = new Set<string>();
    for (const fullPath of container.FullPaths ?? []) {
      const m = /(?:^|\/)(__attach_version1\.0_#[^/]+)\//.exec(fullPath);
      if (m) attachDirs.add(`/${m[1]}`);
    }
    const attachments: ExtractedAttachment[] = [];
    for (const dir of attachDirs) {
      const fname = readMapiStr(`${dir}/__substg1.0_3707`) || readMapiStr(`${dir}/__substg1.0_3704`);
      const binEntry = CFB.find(container, `${dir}/__substg1.0_37010102`);
      if (fname && binEntry?.content) {
        attachments.push({ filename: fname, content: toU8(binEntry.content) });
      }
    }

    return {
      fileName,
      sourceType: 'FILE_MSG',
      sheets: [],
      text,
      subject,
      attachments,
      warnings,
    };
  }

  throw new Error('Formato no soportado. Formatos permitidos: XLSX, XLS, CSV, PDF, DOCX, DOC, TXT, EML, MSG.');
};
