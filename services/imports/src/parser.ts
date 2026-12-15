import * as XLSX from 'xlsx';
import { PDFParse } from 'pdf-parse';
import { ValidationError } from '@controlpro/platform';
import { isDateKey } from '@controlpro/platform';
import type { AttendanceStatusCode, SourceType } from './domain.js';

export const MAX_IMPORT_ROWS = 500;

export interface ParsedRow {
  rowNumber: number;
  raw: Record<string, string>;
}

export interface ParsedTable {
  headers: string[];
  rows: ParsedRow[];
}

export interface ParseInput {
  sourceType: SourceType;
  fileName?: string;
  contentBase64?: string;
  text?: string;
}

const HEADER_HINTS = [
  /rut/,
  /nombre/,
  /trabajador/,
  /funcionario/,
  /fecha/,
  /estado/,
  /asistencia/,
  /entrada/,
  /salida/,
  /departamento/,
  /area/,
  /cargo/,
];

const normalizeHeader = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const cleanCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, '0');
    const day = String(value.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).replace(/\u00a0/g, ' ').trim();
};

const rowHasContent = (row: unknown[]): boolean => row.some((cell) => cleanCell(cell) !== '');

const headerScore = (row: unknown[]): number => {
  const cells = row.map(normalizeHeader).filter(Boolean);
  if (cells.length < 2) return 0;
  return cells.reduce((score, cell) => score + (HEADER_HINTS.some((hint) => hint.test(cell)) ? 1 : 0), 0);
};

const findHeaderIndex = (matrix: unknown[][]): number => {
  let best = -1;
  let bestScore = 0;
  const limit = Math.min(matrix.length, 20);
  for (let index = 0; index < limit; index += 1) {
    const row = matrix[index];
    if (!row || !rowHasContent(row)) continue;
    const score = headerScore(row);
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  }
  if (best >= 0) return best;
  return matrix.findIndex((row) => row && rowHasContent(row));
};

const uniqueHeaders = (row: unknown[]): string[] => {
  const seen = new Map<string, number>();
  return row.map((cell, index) => {
    const base = cleanCell(cell) || `columna_${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
};

const matrixToTable = (matrix: unknown[][]): ParsedTable => {
  const headerIndex = findHeaderIndex(matrix);
  if (headerIndex < 0) throw new ValidationError('El archivo no contiene filas de datos');
  const headers = uniqueHeaders(matrix[headerIndex] ?? []);
  const rows: ParsedRow[] = [];
  for (let index = headerIndex + 1; index < matrix.length; index += 1) {
    const row = matrix[index] ?? [];
    if (!rowHasContent(row)) continue;
    const raw: Record<string, string> = {};
    headers.forEach((header, column) => {
      raw[header] = cleanCell(row[column]);
    });
    rows.push({ rowNumber: rows.length + 1, raw });
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ValidationError(
      `El archivo supera el máximo de ${MAX_IMPORT_ROWS} registros por importación`,
    );
  }
  return { headers, rows };
};

const detectDelimiter = (text: string): string => {
  const sample = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 15);
  const candidates = ['\t', ';', ',', '|'];
  let best = ',';
  let bestScore = 0;
  for (const candidate of candidates) {
    const counts = sample.map((line) => line.split(candidate).length - 1);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const consistent = counts.filter((count) => count > 0).length;
    const score = total > 0 ? total + consistent * 2 : 0;
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
};

/** Parser delimitado con soporte de comillas dobles y campos multilínea. */
export const parseDelimited = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => cell.trim() !== ''));
};

const textToTable = (text: string): ParsedTable => {
  if (!text.trim()) throw new ValidationError('El contenido está vacío');
  const delimiter = detectDelimiter(text);
  const table = parseDelimited(text, delimiter);
  if (table.length < 2 && delimiter !== ' ') {
    // Un solo registro también es válido: se usará la primera línea como encabezado.
    return matrixToTable(table);
  }
  return matrixToTable(table);
};

const jsonToTable = (text: string): ParsedTable => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError('El JSON enviado no es válido');
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? Object.values(parsed as Record<string, unknown>).find((value) => Array.isArray(value))
      : undefined;
  if (!Array.isArray(list) || list.length === 0) {
    throw new ValidationError('El JSON debe contener un arreglo de registros');
  }
  if (Array.isArray(list[0])) return matrixToTable(list as unknown[][]);
  const headers: string[] = [];
  for (const item of list) {
    if (item && typeof item === 'object') {
      for (const key of Object.keys(item)) if (!headers.includes(key)) headers.push(key);
    }
  }
  if (headers.length === 0) throw new ValidationError('El JSON no contiene objetos con campos');
  const matrix: unknown[][] = [headers, ...list.map((item) => {
    const record = (item ?? {}) as Record<string, unknown>;
    return headers.map((header) => record[header] ?? '');
  })];
  return matrixToTable(matrix);
};

const xlsxToTable = (buffer: Buffer): ParsedTable => {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheet) throw new ValidationError('El archivo no contiene hojas');
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' });
  return matrixToTable(matrix);
};

const pdfToText = async (buffer: Buffer): Promise<string> => {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return result.text;
  } finally {
    await parser.destroy();
  }
};

const pdfTextToTable = (text: string): ParsedTable => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim());
  if (lines.length === 0) throw new ValidationError('El PDF no contiene texto extraíble');
  const split = (line: string): string[] =>
    line.includes('\t') ? line.split('\t') : line.split(/\s{2,}/).map((part) => part.trim());
  const headerLine = lines.find((line) => {
    const cells = split(line).map(normalizeHeader);
    return cells.length >= 2 && cells.some((cell) => /rut|nombre|fecha|estado/.test(cell));
  });
  if (!headerLine) {
    throw new ValidationError('No se pudo detectar una tabla en el texto del PDF');
  }
  const headerIndex = lines.indexOf(headerLine);
  const matrix = lines.slice(headerIndex).map(split);
  return matrixToTable(matrix);
};

export const decodeBase64 = (contentBase64: string): Buffer => {
  if (!/^[A-Za-z0-9+/=\s]+$/.test(contentBase64)) {
    throw new ValidationError('contentBase64 no contiene Base64 válido');
  }
  return Buffer.from(contentBase64, 'base64');
};

export const parseImport = async (input: ParseInput): Promise<ParsedTable> => {
  switch (input.sourceType) {
    case 'XLSX':
    case 'XLS':
      if (!input.contentBase64) throw new ValidationError('XLSX/XLS requiere contentBase64');
      return xlsxToTable(decodeBase64(input.contentBase64));
    case 'CSV':
    case 'TXT':
    case 'PASTE': {
      const text = input.text ?? (input.contentBase64 ? decodeBase64(input.contentBase64).toString('utf8') : '');
      return textToTable(text);
    }
    case 'JSON': {
      const text = input.text ?? (input.contentBase64 ? decodeBase64(input.contentBase64).toString('utf8') : '');
      return jsonToTable(text);
    }
    case 'PDF': {
      if (!input.contentBase64) throw new ValidationError('PDF requiere contentBase64');
      const text = await pdfToText(decodeBase64(input.contentBase64));
      return pdfTextToTable(text);
    }
    default:
      throw new ValidationError('Tipo de archivo no soportado');
  }
};

// ---------------------------------------------------------------------------
// Normalización de columnas y valores
// ---------------------------------------------------------------------------

export interface NormalizedImportRow {
  rut: string | null;
  workerName: string | null;
  department: string | null;
  workDate: string | null;
  statusRaw: string;
  statusCode: AttendanceStatusCode | null;
  checkIn: string | null;
  checkOut: string | null;
  lateMinutes: number | null;
  noticeReceiver: string | null;
  notes: string;
}

const normalizeKey = (key: string): string => normalizeHeader(key);

const pick = (raw: Record<string, string>, patterns: RegExp[]): string | null => {
  for (const [key, value] of Object.entries(raw)) {
    const normalized = normalizeKey(key);
    if (value && patterns.some((pattern) => pattern.test(normalized))) return value;
  }
  return null;
};

const STATUS_ALIASES: Record<string, AttendanceStatusCode> = {
  p: 'P',
  presente: 'P',
  asistio: 'P',
  asistencia: 'P',
  ac: 'AC',
  'ausente con aviso': 'AC',
  'ausencia con aviso': 'AC',
  as: 'AS',
  'ausente sin aviso': 'AS',
  'ausencia sin aviso': 'AS',
  at: 'AT',
  atraso: 'AT',
  atrasado: 'AT',
  tarde: 'AT',
  pe: 'PE',
  permiso: 'PE',
  'permiso administrativo': 'PE',
  lic: 'LIC',
  licencia: 'LIC',
  'licencia medica': 'LIC',
  lb: 'LB',
  libre: 'LB',
  'dia libre': 'LB',
  descanso: 'LB',
  fe: 'FE',
  feriado: 'FE',
  feriados: 'FE',
  vac: 'Vac',
  vacacion: 'Vac',
  vacaciones: 'Vac',
};

export const normalizeStatus = (value: string): AttendanceStatusCode | null => {
  const key = normalizeHeader(value);
  if (!key) return null;
  return STATUS_ALIASES[key] ?? null;
};

const isDateKeyValue = (value: string): boolean => isDateKey(value);

export const parseDateValue = (value: string | null): string | null => {
  if (!value) return null;
  const text = value.trim();
  if (!text) return null;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (isoMatch) {
    const key = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return isDateKeyValue(key) ? key : null;
  }
  if (/^\d{4,6}$/.test(text)) {
    const serial = Number(text);
    if (serial > 20000 && serial < 80000) {
      const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
      return date.toISOString().slice(0, 10);
    }
  }
  const match = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(text);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    const day = first > 12 ? first : second > 12 ? second : first;
    const month = first > 12 ? second : second > 12 ? first : second;
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return isDateKeyValue(key) ? key : null;
  }
  return null;
};

const SANTIAGO = 'America/Santiago';

/** Desfase horario de Chile para una fecha local, usando la base IANA del sistema. */
export const santiagoOffset = (date: string, time: string): string => {
  const hhmm = /^\d{2}:\d{2}/.exec(time)?.[0] ?? time;
  const asUtc = new Date(`${date}T${hhmm}:00Z`);
  if (Number.isNaN(asUtc.getTime())) return '-04:00';
  const zoneName = new Intl.DateTimeFormat('en-US', {
    timeZone: SANTIAGO,
    timeZoneName: 'longOffset',
  })
    .formatToParts(asUtc)
    .find((part) => part.type === 'timeZoneName')?.value;
  const match = /GMT([+-]\d{2}:\d{2})/.exec(zoneName ?? '');
  return match?.[1] ?? '-04:00';
};

export const parseTimeValue = (value: string | null): string | null => {
  if (!value) return null;
  const match = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${match[3] ?? '00'}`;
};

export const toInstant = (date: string | null, time: string | null): string | null => {
  if (!date || !time) return null;
  const parsed = parseTimeValue(time);
  if (!parsed) return null;
  const offset = santiagoOffset(date, parsed);
  return `${date}T${parsed}${offset}`;
};

export const normalizeImportRow = (raw: Record<string, string>): NormalizedImportRow => {
  const rut = pick(raw, [/^rut$/, /\brut\b/, /^run$/, /documento/]);
  const workerName = pick(raw, [/nombre/, /trabajador/, /funcionario/, /empleado/]);
  const department = pick(raw, [/departamento/, /^area$/, /unidad/, /gerencia/]);
  const date = pick(raw, [/fecha/, /^dia$/, /periodo/]);
  const statusRaw = pick(raw, [/estado/, /asistencia/, /marca/, /situacion/]) ?? '';
  const checkInRaw = pick(raw, [/entrada/, /ingreso/, /check in/]);
  const checkOutRaw = pick(raw, [/salida/, /egreso/, /check out/]);
  const lateRaw = pick(raw, [/atraso/, /minutos/]);
  const noticeReceiver = pick(raw, [/receptor/, /aviso/, /notificado/]);
  const notes = pick(raw, [/observ/, /nota/, /comentario/, /justific/]) ?? '';

  const workDate = parseDateValue(date);
  const lateMatch = lateRaw ? /(\d{1,4})/.exec(lateRaw) : null;
  const lateMinutes = lateMatch ? Number(lateMatch[1]) : null;
  return {
    rut: rut ? rut.trim() : null,
    workerName: workerName?.trim() || null,
    department: department?.trim() || null,
    workDate,
    statusRaw,
    statusCode: normalizeStatus(statusRaw),
    checkIn: toInstant(workDate, checkInRaw),
    checkOut: toInstant(workDate, checkOutRaw),
    lateMinutes: lateMinutes !== null && Number.isFinite(lateMinutes) ? lateMinutes : null,
    noticeReceiver: noticeReceiver?.trim() || null,
    notes: notes.trim(),
  };
};
