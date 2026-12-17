import { strToU8, zipSync } from 'fflate';

export interface ExcelFormulaCell {
  formula: string;
  numFmt?: 'pct' | 'int';
}

export type ExcelCellValue = string | number | boolean | null | undefined | ExcelFormulaCell;

export interface ExcelSheetInput {
  name: string;
  headers: string[];
  rows: ExcelCellValue[][];
  columnWidths?: number[];
  freezeTopRow?: boolean;
  freezeCols?: number;
  colorAttendanceCells?: boolean;
  autoFilter?: boolean;
}

const escapeXml = (val: unknown): string =>
  String(val ?? '')
    // Eliminar caracteres de control inválidos en XML 1.0 antes de codificar entidades
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const isFormulaCell = (val: ExcelCellValue): val is ExcelFormulaCell =>
  typeof val === 'object' && val !== null && 'formula' in val && typeof val.formula === 'string';

const colLetter = (colIdx: number): string => {
  let n = colIdx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

const safeSheetNames = (sheets: ExcelSheetInput[]): string[] => {
  const used = new Set<string>();
  return sheets.map((s, index) => {
    const base = s.name.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || `Hoja ${index + 1}`;
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
      const tail = ` (${suffix++})`;
      candidate = `${base.slice(0, Math.max(1, 31 - tail.length))}${tail}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
};

// Índices de estilo en xl/styles.xml (cellXfs):
// 0 = Normal c/ borde fino
// 1 = Encabezado Cambiaso (#082840, texto blanco negrita centrado)
// 2 = Presente P / ✓ (verde suave)
// 3 = Inasistencia AS / A / AC (rojo suave negrita)
// 4 = Libre LIB (teal suave negrita)
// 5 = Licencia LIC / L/M (rosa/amarillo suave)
// 6 = Vacaciones VAC / V (azul suave)
// 7 = Atraso AT / Atrasado (naranja suave)
// 8 = Permiso PE / C/P / PP (morado suave)
// 9 = Fila resumen/totales (gris pizarra negrita)
const CODE_STYLE_MAP: Record<string, number> = {
  P: 2,
  '✓': 2,
  PP: 8,
  'P/P': 8,
  PE: 8,
  'C/P': 8,
  AS: 3,
  A: 3,
  AC: 3,
  LIB: 4,
  LIC: 5,
  'L/M': 5,
  L: 5,
  VAC: 6,
  V: 6,
  AT: 7,
  PC: 8,
  'C/T': 2,
};

const resolveCellStyleIdx = (
  val: ExcelCellValue,
  rIdx: number,
  colorAttendanceCells?: boolean,
  isTotalsRow?: boolean
): number => {
  if (rIdx === 0) return 1;
  if (isFormulaCell(val) && val.numFmt === 'pct') return 10;
  if (isTotalsRow) return 9;
  if (colorAttendanceCells && typeof val === 'string') {
    const key = val.trim().toUpperCase();
    if (CODE_STYLE_MAP[key] !== undefined) return CODE_STYLE_MAP[key];
  }
  return 0;
};

/** Descarga segura diferida en navegador: ancla `<a>` al DOM y difiere `revokeObjectURL` para evitar descargas truncadas. */
export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body?.appendChild(a);
  try {
    a.click();
  } finally {
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1500);
  }
};

/** Genera bytes binarios válidos de un libro `.xlsx` multi-hoja estilizado con fórmulas y autofiltros. */
export const buildXlsxBytes = (sheets: ExcelSheetInput[]): Uint8Array => {
  const safeSheets = (sheets.length > 0 ? sheets : [{ name: 'Datos', headers: ['Sin datos'], rows: [] }]).map(s =>
    s.headers.length === 0 && s.rows.length === 0 ? { ...s, headers: ['Sin datos'], rows: [] } : s
  );
  const sheetNames = safeSheetNames(safeSheets);

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      safeSheets
        .map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join('') +
      '</Types>'
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>'
    ),
    'xl/styles.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>' +
      '<fonts count="9">' +
      '<font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF115E59"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF9D174D"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF9A3412"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="11">' +
      '<fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF082840"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFCCFBF1"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFCE7F3"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFFEDD5"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFF3E8FF"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="2">' +
      '<border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border>' +
      '<left style="thin"><color rgb="FFCBD5E1"/></left>' +
      '<right style="thin"><color rgb="FFCBD5E1"/></right>' +
      '<top style="thin"><color rgb="FFCBD5E1"/></top>' +
      '<bottom style="thin"><color rgb="FFCBD5E1"/></bottom>' +
      '<diagonal/>' +
      '</border>' +
      '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="11">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
      '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="5" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="0" fillId="9" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="0" fontId="8" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
      '<xf numFmtId="164" fontId="8" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>' +
      '</cellXfs>' +
      '</styleSheet>'
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' +
      sheetNames.map((name, idx) => `<sheet name="${escapeXml(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`).join('') +
      '</sheets></workbook>'
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      safeSheets.map((_, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`).join('') +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>'
    ),
  };

  safeSheets.forEach((sheet, idx) => {
    const allRows: ExcelCellValue[][] = [sheet.headers, ...sheet.rows];
    const colCount = Math.max(1, allRows.reduce((m, r) => Math.max(m, r.length), sheet.headers.length));

    const computedWidths = Array.from({ length: colCount }, (_, cIdx) => {
      if (sheet.columnWidths?.[cIdx]) return sheet.columnWidths[cIdx];
      let maxLen = String(sheet.headers[cIdx] ?? '').length;
      const sampleCount = Math.min(allRows.length, 250);
      for (let r = 1; r < sampleCount; r++) {
        const cell = allRows[r]?.[cIdx];
        const len = isFormulaCell(cell) ? 8 : String(cell ?? '').length;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(5.5, Math.min(40, maxLen + 3));
    });

    const colsXml = `<cols>${computedWidths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join('')}</cols>`;
    const refRange = `A1:${colLetter(colCount - 1)}${allRows.length}`;
    const dimensionXml = `<dimension ref="${refRange}"/>`;
    const autoFilterXml = sheet.autoFilter !== false && sheet.rows.length > 0
      ? `<autoFilter ref="${refRange}"/>`
      : '';

    const freezeRows = sheet.freezeTopRow === false ? 0 : 1;
    const freezeCols = Math.max(0, sheet.freezeCols ?? 0);
    const topLeftRef = `${colLetter(freezeCols)}${freezeRows + 1}`;
    const activePane = freezeCols > 0 && freezeRows > 0
      ? 'bottomRight'
      : freezeCols > 0
        ? 'topRight'
        : 'bottomLeft';
    const sheetViewsXml =
      freezeRows > 0 || freezeCols > 0
        ? `<sheetViews><sheetView workbookViewId="0"><pane ${freezeCols > 0 ? `xSplit="${freezeCols}" ` : ''}${freezeRows > 0 ? `ySplit="${freezeRows}" ` : ''}topLeftCell="${topLeftRef}" activePane="${activePane}" state="frozen"/></sheetView></sheetViews>`
        : '';

    const rowsXml = allRows.map((row, rIdx) => {
      const firstLabel = String(row?.[0] ?? '').toLowerCase();
      const isTotalsRow = rIdx > 0 && (firstLabel.startsWith('totales') || firstLabel === 'total');
      const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
        const val = row[cIdx];
        const ref = `${colLetter(cIdx)}${rIdx + 1}`;
        const styleIdx = resolveCellStyleIdx(val, rIdx, sheet.colorAttendanceCells, isTotalsRow);
        if (isFormulaCell(val)) {
          return `<c r="${ref}" s="${styleIdx}"><f>${escapeXml(val.formula.replace(/^=/, ''))}</f></c>`;
        }
        if (val === null || val === undefined || val === '') {
          return `<c r="${ref}" s="${styleIdx}"/>`;
        }
        if (typeof val === 'number' && Number.isFinite(val)) {
          return `<c r="${ref}" s="${styleIdx}"><v>${val}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${escapeXml(val)}</t></is></c>`;
      }).join('');
      return `<row r="${rIdx + 1}"${rIdx === 0 ? ' ht="24" customHeight="1"' : ''}>${cellsXml}</row>`;
    }).join('');

    files[`xl/worksheets/sheet${idx + 1}.xml`] = strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      dimensionXml +
      sheetViewsXml +
      colsXml +
      `<sheetData>${rowsXml}</sheetData>` +
      autoFilterXml +
      '</worksheet>'
    );
  });

  return zipSync(files);
};

export const downloadXlsxWorkbook = (filename: string, sheets: ExcelSheetInput[]): void => {
  const bytes = buildXlsxBytes(sheets);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
};

export const downloadJsonFile = (filename: string, data: unknown): void => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, filename.endsWith('.json') ? filename : `${filename}.json`);
};
