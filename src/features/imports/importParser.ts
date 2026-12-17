import { AttendanceStatus, Worker } from '../../types/domain';
import { fallbackOfficialCode, normalizeOfficialCode } from '../../domain/attendanceCatalog';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { isForbiddenShiftValue } from '../../utils/scheduleEngine';

export type ImportMode = 'workers' | 'attendance';
export type ImportField =
  | 'name'
  | 'rut'
  | 'section'
  | 'jobTitle'
  | 'shift'
  | 'hireDate'
  | 'date'
  | 'status'
  | 'comment';

export interface ColumnMapping {
  name: number;
  rut: number;
  section: number;
  date: number;
  status: number;
  jobTitle?: number;
  shift?: number;
  hireDate?: number;
  comment?: number;
}

export interface PeriodHint {
  year: number;
  month: number; // 1-12
}

export interface WorkerImportRow {
  kind: 'worker';
  id: string;
  index: number;
  rawName: string;
  rawRut: string;
  rawSection: string;
  rawJobTitle?: string;
  rawShift?: string;
  rawHireDate?: string;
  status: 'valid' | 'error';
  errors: string[];
  parsedWorker?: Omit<Worker, 'id'>;
}

export interface AttendanceImportRow {
  kind: 'attendance';
  id: string;
  index: number;
  rawName: string;
  rawRut: string;
  rawDate: string;
  rawStatus: string;
  rawComment?: string;
  dateKey?: string;
  parsedStatus?: AttendanceStatus;
  typeCode?: string;
  originalCode?: string;
  workerId?: string;
  workerName?: string;
  status: 'valid' | 'error';
  errors: string[];
}

export type ImportRow = WorkerImportRow | AttendanceImportRow;

export type ImportAnalysis =
  | { kind: 'workers'; rows: WorkerImportRow[]; valid: number; error: number; wideFormat: false }
  | { kind: 'attendance'; rows: AttendanceImportRow[]; valid: number; error: number; wideFormat: boolean };

export interface SheetData {
  headers: string[];
  rows: unknown[][];
  headerRowIndex: number;
  periodHint?: PeriodHint;
  sectionHint?: string;
}

export const NO_COLUMN = -1;

// ---------------------------------------------------------------------------
// Normalización y detección de columnas
// ---------------------------------------------------------------------------

export const normalize = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

const includesAny = (haystack: string, words: string[]): boolean =>
  words.some(word => haystack.includes(word));

export const HEADER_HINTS: Record<ImportField, string[]> = {
  name: ['trabajador', 'nombre', 'empleado', 'funcionario', 'persona', 'colaborador', 'apellido'],
  rut: ['rut', 'run', 'dni', 'cedula', 'identificacion', 'documento'],
  section: ['seccion', 'area', 'departamento', 'unidad', 'gerencia', 'planta', 'faena', 'ubicacion'],
  jobTitle: ['cargo', 'puesto', 'funcion', 'ocupacion', 'rol'],
  shift: ['turno', 'jornada'],
  hireDate: ['ingreso', 'contratacion', 'contrato', 'fecha ingreso'],
  date: ['fecha', 'dia', 'day', 'date', 'periodo'],
  status: ['tipo', 'estado', 'ausencia', 'motivo', 'asistencia', 'novedad', 'evento', 'justificacion'],
  comment: ['observacion', 'comentario', 'detalle', 'nota', 'glosa'],
};

const CORE_HEADER_FIELDS: ImportField[] = ['name', 'rut', 'section', 'date', 'status'];

/** Columnas de métricas, totales, porcentajes o filtros que nunca deben mapearse como estado/fecha/trabajador. */
export const isAggregateSummaryHeader = (header: string): boolean => {
  const norm = normalize(header);
  if (!norm) return false;
  return (
    norm.includes('porcentaje') ||
    norm.includes('subtotal') ||
    norm.includes('total') ||
    norm.includes('cantidad') ||
    norm.includes('promedio') ||
    norm.includes('acumulad') ||
    norm.includes('resumen') ||
    norm.includes('dias libres') ||
    norm.includes('dias de ausencia') ||
    norm.includes('dias ausencia') ||
    norm.includes('dias trabajados') ||
    norm === 'filtro' ||
    norm.includes('%')
  );
};

export const guessColumn = (headers: string[], field: ImportField): number => {
  const normalized = headers.map(normalize);
  const words = HEADER_HINTS[field];
  const exact = normalized.findIndex((h, i) => !isAggregateSummaryHeader(headers[i]) && words.some(w => h === w));
  if (exact !== NO_COLUMN) return exact;
  return normalized.findIndex((h, i) => !isAggregateSummaryHeader(headers[i]) && includesAny(h, words));
};

export const guessMapping = (headers: string[], sampleRows: unknown[][] = []): ColumnMapping => {
  const mapping: ColumnMapping = {
    name: guessColumn(headers, 'name'),
    rut: guessColumn(headers, 'rut'),
    section: guessColumn(headers, 'section'),
    date: guessColumn(headers, 'date'),
    status: guessColumn(headers, 'status'),
  };
  // Si "status" cayó en una columna exclusivamente numérica/decimal (ej. conteos o ratios) habiendo columnas de días, descartarlo.
  if (mapping.status !== NO_COLUMN && sampleRows.length > 0) {
    const dayLikeCols = headers.filter(h => /^\d{1,2}$/.test(normalize(h)) || parseExcelDate(h)).length;
    const statusSamples = sampleRows
      .slice(0, 15)
      .map(row => String(row?.[mapping.status] ?? '').trim())
      .filter(Boolean);
    if (
      dayLikeCols >= 5 &&
      statusSamples.length > 0 &&
      statusSamples.every(val => /^-?\d+([.,]\d+)?%?$/.test(val))
    ) {
      mapping.status = NO_COLUMN;
    }
  }
  if (mapping.rut === NO_COLUMN) {
    const normalized = headers.map(normalize);
    const codeIdx = normalized.findIndex(h => h === 'codigo' || h === 'cod' || h.includes('codigo'));
    const looksLikeRut = (colIdx: number) =>
      colIdx !== NO_COLUMN &&
      sampleRows.slice(0, 15).some(row => {
        const val = String(row?.[colIdx] ?? '').trim();
        return /^\d{1,2}(?:\.\d{2,3}){2}-[\dkK]$|^\d{6,8}-[\dkK]$/.test(val);
      });
    if (looksLikeRut(codeIdx)) {
      mapping.rut = codeIdx;
    } else {
      const detectedByValue = headers.findIndex((_, idx) => looksLikeRut(idx));
      if (detectedByValue !== NO_COLUMN) mapping.rut = detectedByValue;
    }
  }
  const jobTitle = guessColumn(headers, 'jobTitle');
  const shift = guessColumn(headers, 'shift');
  const hireDate = guessColumn(headers, 'hireDate');
  const comment = guessColumn(headers, 'comment');
  if (jobTitle !== NO_COLUMN) mapping.jobTitle = jobTitle;
  if (shift !== NO_COLUMN) mapping.shift = shift;
  if (hireDate !== NO_COLUMN) mapping.hireDate = hireDate;
  if (comment !== NO_COLUMN) mapping.comment = comment;
  return mapping;
};

/** Busca la fila real de encabezados: los archivos suelen traer títulos arriba. */
export const findHeaderRow = (rows: unknown[][]): number => {
  const limit = Math.min(rows.length, 15);
  let best = 0;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cells = (rows[i] ?? []).map(normalize).filter(Boolean);
    if (!cells.length) continue;
    const groups = new Set<ImportField>();
    let dayNumbers = 0;
    cells.forEach(cellValue => {
      CORE_HEADER_FIELDS.forEach(field => {
        if (HEADER_HINTS[field].some(word => cellValue.includes(word))) groups.add(field);
      });
      if (/^(?:[1-9]|[12]\d|3[01])$/.test(cellValue)) dayNumbers++;
    });
    const bonus = dayNumbers >= 5 ? 2 : 0;
    const score = groups.size + bonus;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : 0;
};

/** Decodifica bytes CSV intentando UTF-8 estricto y cayendo a Windows-1252 (Excel español). */
export const decodeCsvBytes = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
};

// ---------------------------------------------------------------------------
// Lectura de hojas
// ---------------------------------------------------------------------------

/** Parser CSV propio: detecta delimitador fuera de comillas y respeta comillas. No convierte tipos. */
export const parseCsv = (text: string): string[][] => {
  const candidates = [',', ';', '\t', '|'];
  const sampleCounts: Record<string, number> = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  let sampleLines = 0;
  let sampleInQuotes = false;

  for (let i = 0; i < text.length && sampleLines < 5; i++) {
    const ch = text[i];
    if (sampleInQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') i++;
        else sampleInQuotes = false;
      }
    } else if (ch === '"') {
      sampleInQuotes = true;
    } else if (ch === '\n') {
      sampleLines++;
    } else if (ch in sampleCounts) {
      sampleCounts[ch]++;
    }
  }

  let delimiter = ',';
  let bestCount = 0;
  for (const candidate of candidates) {
    if (sampleCounts[candidate] > bestCount) {
      bestCount = sampleCounts[candidate];
      delimiter = candidate;
    }
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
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
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map(r => r.map(c => c.replace(/^\uFEFF/, '').trim()));
};

const MONTHS_ES: Record<string, number> = {
  ene: 0, enero: 0, feb: 1, febrero: 1, mar: 2, marzo: 2, abr: 3, abril: 3,
  may: 4, mayo: 4, jun: 5, junio: 5, jul: 6, julio: 6, ago: 7, agosto: 7,
  sep: 8, septiembre: 8, set: 8, oct: 9, octubre: 9, nov: 10, noviembre: 10,
  dic: 11, diciembre: 11,
};

const extractMonthNumber = (text: string): number | undefined => {
  for (const token of text.split(/[^a-z]+/)) {
    if (token.length >= 3 && MONTHS_ES[token] !== undefined) return MONTHS_ES[token] + 1;
  }
  return undefined;
};

/** Detecta mes y año en filas de título o nombre de hoja (p. ej. "Diciembre 2026" o "Mes: NOVIEMBRE" + "Año 2026"). */
export const detectPeriodHint = (titleRows: unknown[][], sheetName?: string): PeriodHint | undefined => {
  const texts: string[] = [];
  if (sheetName) texts.push(normalize(sheetName));
  for (const row of titleRows) {
    for (const cellValue of row ?? []) {
      const t = normalize(cellValue);
      if (t) texts.push(t);
    }
  }

  let fallbackYear: number | undefined;
  let fallbackMonth: number | undefined;

  for (const text of texts) {
    const monthYear = text.match(/\b([a-z]{3,10})\s*(?:de\s*)?(20\d{2}|19\d{2})\b/);
    if (monthYear && MONTHS_ES[monthYear[1]] !== undefined) {
      return { year: Number(monthYear[2]), month: MONTHS_ES[monthYear[1]] + 1 };
    }
    const numYear = text.match(/\b(0?[1-9]|1[0-2])[/\-](20\d{2})\b/) ?? text.match(/\b(20\d{2})[/\-](0?[1-9]|1[0-2])\b/);
    if (numYear) {
      const a = Number(numYear[1]);
      const b = Number(numYear[2]);
      return a > 1900 ? { year: a, month: b } : { year: b, month: a };
    }
    if (!fallbackYear) {
      const y = text.match(/\b(20\d{2}|19\d{2})\b/);
      if (y) fallbackYear = Number(y[1]);
    }
    if (!fallbackMonth) {
      fallbackMonth = extractMonthNumber(text);
    }
  }
  if (fallbackMonth) return { year: fallbackYear ?? new Date().getFullYear(), month: fallbackMonth };
  return undefined;
};

const toTitleCase = (value: string): string =>
  value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');

/** Deduce el nombre probable de la sección desde el nombre de hoja o encabezado de título. */
export const detectSectionHint = (titleRows: unknown[][], sheetName?: string): string | undefined => {
  const cleanLabel = (raw: string): string | undefined => {
    const norm = normalize(raw);
    if (!norm || /^\d+$/.test(norm)) return undefined;
    const stripped = raw
      .replace(/asistencia/gi, '')
      .replace(/secci[oó]n/gi, '')
      .replace(/\b(ene|enero|feb|febrero|mar|marzo|abr|abril|may|mayo|jun|junio|jul|julio|ago|agosto|sep|septiembre|set|oct|octubre|nov|noviembre|dic|diciembre)\b/gi, '')
      .replace(/\b(19|20)\d{2}\b/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .trim();
    return stripped.length >= 3 && stripped.length <= 40 ? toTitleCase(stripped) : undefined;
  };
  const isGenericSheetName = (name?: string): boolean => {
    const n = normalize(name ?? '');
    return !n || /^(hoja\s*\d*|sheet\s*\d*|pegado\s*outlook|outlook|datos|import\w*)$/.test(n);
  };
  if (sheetName && !isGenericSheetName(sheetName)) {
    const candidate = cleanLabel(sheetName);
    if (candidate) return candidate;
  }
  for (const row of titleRows.slice(0, 4)) {
    for (const cellValue of row ?? []) {
      const s = String(cellValue ?? '').trim();
      if (!s) continue;
      if ((/secci[oó]n/i.test(s) || /^asistencia\s+/i.test(s)) && !/jefe de/i.test(s)) {
        const candidate = cleanLabel(s);
        if (candidate) return candidate;
      }
    }
  }
  return undefined;
};

/** Limpia filas vacías, detecta encabezados, período/sección sugeridos y ancho de columnas. */
export const prepareSheet = (matrix: unknown[][], sheetName?: string): SheetData => {
  const clean = matrix.filter(row => Array.isArray(row) && row.some(v => String(v ?? '').trim() !== ''));
  if (clean.length < 2) throw new Error('El archivo está vacío o no tiene datos.');

  const headerRowIndex = findHeaderRow(clean);
  const width = clean.reduce((max, row) => Math.max(max, row.length), 0);
  const headers = Array.from({ length: width }, (_, i) => {
    const header = String(clean[headerRowIndex]?.[i] ?? '').trim();
    if (header) return header;
    if (headerRowIndex > 0) {
      const above = String(clean[headerRowIndex - 1]?.[i] ?? '').trim();
      if (above && (isAggregateSummaryHeader(above) || above.length > 3)) return above;
    }
    return `Columna ${i + 1}`;
  });
  const rows = clean.slice(headerRowIndex + 1);
  if (!rows.length) throw new Error('El archivo solo contiene encabezados.');
  const titleRows = clean.slice(0, headerRowIndex);
  let periodHint = detectPeriodHint(titleRows, sheetName);
  if (!periodHint) {
    const numericDayHeaders = headers.filter(h => /^(?:[1-9]|[12]\d|3[01])$/.test(normalize(h))).length;
    if (numericDayHeaders >= 10) {
      const now = new Date();
      periodHint = { year: now.getFullYear(), month: now.getMonth() + 1 };
    }
  }
  const sectionHint = detectSectionHint(titleRows, sheetName);
  return { headers, rows, headerRowIndex, periodHint, sectionHint };
};

export const toKey = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** Valida sin desbordes (31/02, mes 13, etc). */
const validKey = (year: number, month: number, day: number): string | null => {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return toKey(date);
};

/** Serial de Excel → clave YYYY-MM-DD (sin depender de SheetJS). */
const excelSerialToKey = (serial: number): string | null => {
  const whole = Math.floor(serial);
  if (whole < 1 || whole > 2_958_465) return null; // hasta 9999-12-31
  // Excel tiene el bug del 29/02/1900: para seriales < 60 hay que sumar un día.
  const adjusted = whole < 60 ? whole + 1 : whole;
  const utc = new Date(Date.UTC(1899, 11, 30) + adjusted * 86_400_000);
  return validKey(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
};

/**
 * Reconoce fechas en muchos formatos: serial de Excel, ISO, dd/mm/aaaa,
 * dd-mm-aa, "10 de diciembre de 2026", etc. Devuelve null si no es fecha.
 */
export const parseExcelDate = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return validKey(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Algunos exportadores dejan la hora pegada al día siguiente (23:59).
    const frac = value - Math.floor(value);
    const serial = frac >= 0.9 || frac <= 0.1 ? Math.round(value) : Math.floor(value);
    return excelSerialToKey(serial);
  }
  const text = String(value).trim();
  if (!text) return null;

  // Serial Excel numérico convertido a string (rango razonable 1982–2064, no confunde con RUT de 8 dígitos).
  if (/^\d{5}$/.test(text)) {
    const serial = Number(text);
    if (serial >= 30_000 && serial <= 60_000) return excelSerialToKey(serial);
  }

  let match = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?:[T\s].*)?$/.exec(text);
  if (match) return validKey(Number(match[1]), Number(match[2]), Number(match[3]));

  match = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(text);
  if (match) {
    const year = match[3].length === 2
      ? (Number(match[3]) > 50 ? 1900 + Number(match[3]) : 2000 + Number(match[3]))
      : Number(match[3]);
    return validKey(year, Number(match[2]), Number(match[1]));
  }

  const normalized = normalize(text);
  const monthMatch = normalized.match(/^(\d{1,2})[\s\-\/]*(?:de\s+)?([a-z]+)(?:[\s\-\/]*(?:de\s+)?(\d{2,4}))?$/);
  if (monthMatch && MONTHS_ES[monthMatch[2].slice(0, 3)] !== undefined) {
    const month = MONTHS_ES[monthMatch[2].slice(0, 3)];
    const year = monthMatch[3]
      ? (monthMatch[3].length === 2 ? 2000 + Number(monthMatch[3]) : Number(monthMatch[3]))
      : new Date().getFullYear();
    return validKey(year, month + 1, Number(monthMatch[1]));
  }

  // dd/mm sin año → año actual
  match = /^(\d{1,2})[/\-](\d{1,2})$/.exec(text);
  if (match) return validKey(new Date().getFullYear(), Number(match[2]), Number(match[1]));

  return null;
};

// ---------------------------------------------------------------------------
// Estados / tipos de ausencia
// ---------------------------------------------------------------------------

export const parseStatus = (value: unknown): AttendanceStatus | null => {
  const raw = String(value ?? '').trim();
  const text = normalize(raw);
  if (!text) return null;

  const direct = normalizeOfficialCode(raw);
  if (direct) return direct.entry.baseStatus;

  if (text === 'pp' || text === 'p/p' || text.includes('presente con permiso') || text.includes('retiro anticipado') || text.includes('salio antes con permiso')) {
    return AttendanceStatus.PRESENT;
  }
  if (text === 'pc' || text.includes('pacto compensatorio') || text.includes('pacto compensa')) {
    return AttendanceStatus.PC;
  }
  if (text === 'lib' || text === 'libre' || text.includes('dia libre') || text === 'descanso programado') {
    return AttendanceStatus.LIB;
  }
  // Evaluar negaciones y causales específicas antes de coincidencias positivas genéricas.
  if (includesAny(text, ['no asistio', 'no se present', 'no presente', 'ausente', 'absent', 'inasistencia', 'ausencia', 'falta', 'suspend', 'suspension', 'retiro'])) {
    return AttendanceStatus.ABSENT;
  }
  if (includesAny(text, ['atraso', 'atrasado', 'tarde', 'late', 'retraso', 'tardanza'])) return AttendanceStatus.LATE;
  if (includesAny(text, ['licencia', 'medica', 'license', 'reposo', 'enfermo', 'enfermedad'])) return AttendanceStatus.LICENSE;
  if (includesAny(text, ['vacacion', 'vacation', 'feriado legal'])) return AttendanceStatus.VACATION;
  if (includesAny(text, ['permiso especial', 'matrimonio', 'fallecimiento', 'nacimiento', 'permiso', 'permit', 'administrativo', 'personal', 'sin goce'])) {
    return AttendanceStatus.PERMIT;
  }
  if (includesAny(text, ['presente', 'asistio', 'present', 'ok', 'trabajado', 'normal', 'cambio turno'])) {
    return AttendanceStatus.PRESENT;
  }

  // Códigos de planilla históricos / cortos
  if (text === 'as' || text === 'ac' || text === 'a' || text === 'f' || text === 'i' || text === 's/a') return AttendanceStatus.ABSENT;
  if (text === 'at' || text === 'a/t' || text === 't') return AttendanceStatus.LATE;
  if (text === 'pe' || text === 'pa' || text === 'c/p') return AttendanceStatus.PERMIT;
  if (text === 'l' || text === 'l/m' || text === 'l/c' || text === 'lm' || text === 'lic') return AttendanceStatus.LICENSE;
  if (text === 'v' || text === 'va' || text === 'vac') return AttendanceStatus.VACATION;
  if (text === 'p' || text === 'x' || text === 'c/t') return AttendanceStatus.PRESENT;
  return null;
};

/** Normaliza token crudo al código oficial central (AS, AC, LIB, LIC, P, PP, PE, VAC, AT, PC), preservando variante original. */
export const resolveOfficialImportCode = (
  rawStatus: string,
  parsedStatus: AttendanceStatus,
  rawComment?: string
): { typeCode: string; originalCode?: string } => {
  const direct = normalizeOfficialCode(rawStatus);
  if (direct) {
    return {
      typeCode: direct.officialCode,
      originalCode: direct.normalizedFromVariant ? direct.originalCode : undefined,
    };
  }
  const text = normalize(rawStatus);
  if (parsedStatus === AttendanceStatus.PRESENT) {
    if (text === 'pp' || text === 'p/p' || text.includes('permiso') || text.includes('retiro') || rawComment?.trim()) {
      return { typeCode: 'PP', originalCode: text !== 'pp' && text !== 'presente' ? rawStatus.trim() : undefined };
    }
    return { typeCode: 'P', originalCode: text !== 'p' && text !== 'presente' ? rawStatus.trim() : undefined };
  }
  if (parsedStatus === AttendanceStatus.ABSENT) {
    if (text === 'ac' || text === 'c/a' || text.includes('con aviso') || text.includes('justific') || rawComment?.trim()) {
      return { typeCode: 'AC', originalCode: text !== 'ac' ? rawStatus.trim() : undefined };
    }
    return { typeCode: 'AS', originalCode: text !== 'as' ? rawStatus.trim() : undefined };
  }
  const official = fallbackOfficialCode(parsedStatus, Boolean(rawComment?.trim()));
  return {
    typeCode: official,
    originalCode: text && text !== normalize(official) ? rawStatus.trim() : undefined,
  };
};

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
  [AttendanceStatus.PRESENT]: 'Presente (P / PP)',
  [AttendanceStatus.ABSENT]: 'Inasistencia (AS / AC)',
  [AttendanceStatus.LATE]: 'Atrasado (AT)',
  [AttendanceStatus.LICENSE]: 'Licencia médica (LIC)',
  [AttendanceStatus.VACATION]: 'Vacaciones (VAC)',
  [AttendanceStatus.PERMIT]: 'Permiso Especial (PE)',
  [AttendanceStatus.LIB]: 'Libre / Descanso (LIB)',
  [AttendanceStatus.PC]: 'Pacto Compensatorio (PC)',
};

export const statusLabel = (status: AttendanceStatus): string => STATUS_LABELS[status] ?? status;

/**
 * Comentario a guardar al importar. Solo se agrega cuando aporta información:
 * no inventa comentarios para AS ni LIB para preservar su clasificación limpia.
 */
export const buildImportComment = (
  status: AttendanceStatus,
  rawStatus: string,
  rawComment?: string
): string | undefined => {
  const explicit = rawComment?.trim();
  if (explicit) return explicit.slice(0, 500);
  const raw = normalize(rawStatus);
  if (!raw) return undefined;
  if (status === AttendanceStatus.PRESENT) {
    return raw === 'pp' || raw === 'p/p' || raw === 'c/t' || raw.includes('permiso') || raw.includes('turno') || raw.includes('retiro')
      ? `Importado: ${rawStatus}`
      : undefined;
  }
  if (status === AttendanceStatus.ABSENT) {
    return raw === 'ac' || raw === 'c/a' || raw.includes('con aviso') || raw.includes('justific') ? `Importado: ${rawStatus}` : undefined;
  }
  if (status === AttendanceStatus.LIB) {
    return raw === 'lib' || raw === 'libre' ? undefined : `Importado: ${rawStatus}`;
  }
  return `Importado: ${rawStatus}`;
};

// ---------------------------------------------------------------------------
// Coincidencia de trabajadores
// ---------------------------------------------------------------------------

interface WorkerIndex {
  byRut: Map<string, Worker>;
  byExactName: Map<string, Worker | null>;
  tokenized: { worker: Worker; words: Set<string> }[];
}

const buildWorkerIndex = (workers: Worker[]): WorkerIndex => {
  const byRut = new Map<string, Worker>();
  const byExactName = new Map<string, Worker | null>();
  const tokenized: { worker: Worker; words: Set<string> }[] = [];

  for (const worker of workers) {
    const rut = cleanRut(worker.rut);
    if (rut && !byRut.has(rut)) byRut.set(rut, worker);

    const exact = normalize(worker.name);
    if (exact) {
      byExactName.set(exact, byExactName.has(exact) ? null : worker);
      tokenized.push({
        worker,
        words: new Set(exact.split(/\s+/).filter(Boolean)),
      });
    }
  }
  return { byRut, byExactName, tokenized };
};

const matchWorkerWithIndex = (rawRut: string, rawName: string, index: WorkerIndex): Worker | undefined => {
  const clean = cleanRut(rawRut);
  if (clean) {
    const byRut = index.byRut.get(clean);
    if (byRut) return byRut;
    // Si la fila entrega un RUT estructurado que no existe, no arriesgar falso positivo por homónimo.
    if (clean.length >= 7) return undefined;
  }

  const name = normalize(rawName);
  if (!name) return undefined;
  const exact = index.byExactName.get(name);
  if (exact) return exact;
  if (exact === null) return undefined; // nombres duplicados exactos → ambiguo

  const tokens = name.split(/\s+/).filter(t => t.length > 2);
  if (!tokens.length) return undefined;

  let best: Worker | undefined;
  let bestScore = 0;
  let tie = false;

  for (const entry of index.tokenized) {
    let score = 0;
    for (const token of tokens) {
      if (entry.words.has(token)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry.worker;
      tie = false;
    } else if (score > 0 && score === bestScore) {
      tie = true;
    }
  }

  if (tie) return undefined;
  return best && (bestScore >= 2 || (tokens.length === 1 && bestScore === 1)) ? best : undefined;
};

/** RUT exacto → nombre exacto → similitud por palabras completas sin empates. */
export const matchWorker = (rawRut: string, rawName: string, workers: Worker[]): Worker | undefined =>
  matchWorkerWithIndex(rawRut, rawName, buildWorkerIndex(workers));

// ---------------------------------------------------------------------------
// Análisis
// ---------------------------------------------------------------------------

export const parseDayNumberHeader = (header: string, period?: PeriodHint): string | null => {
  if (!period) return null;
  const text = normalize(header);
  const match = /^(?:(?:do|lu|ma|mi|ju|vi|sa|dom|lun|mar|mie|jue|vie|sab)\s+)?(\d{1,2})$/.exec(text);
  if (!match) return null;
  const day = Number(match[1]);
  return validKey(period.year, period.month, day);
};

export const dateColumnsOf = (headers: string[], period?: PeriodHint): number[] => {
  const fullDates = headers.reduce<number[]>((acc, header, index) => {
    if (parseExcelDate(header)) acc.push(index);
    return acc;
  }, []);
  if (fullDates.length >= 2 || !period) return fullDates;

  const dayColumns = headers.reduce<number[]>((acc, header, index) => {
    if (parseDayNumberHeader(header, period)) acc.push(index);
    return acc;
  }, []);
  return dayColumns.length >= 5 ? dayColumns : fullDates;
};

export const suggestMode = (mapping: ColumnMapping, headers: string[], period?: PeriodHint): ImportMode => {
  const wide = dateColumnsOf(headers, period).length >= 2;
  return wide || (mapping.date !== NO_COLUMN && mapping.status !== NO_COLUMN) ? 'attendance' : 'workers';
};

const cell = (row: unknown[], index: number): unknown =>
  index >= 0 && index < row.length ? row[index] : '';

export interface AnalyzeParams {
  headers: string[];
  rows: unknown[][];
  mapping: ColumnMapping;
  mode: ImportMode;
  workers: Worker[];
  headerRowIndex?: number;
  periodHint?: PeriodHint;
  defaultSection?: string;
}

const parseShiftValue = (raw?: string): 'Mañana' | 'Tarde' | 'Noche' => {
  const text = normalize(raw);
  if (text.includes('noche') || text.includes('nocturn') || text === '3') return 'Noche';
  if (text.includes('tarde') || text.includes('vespert') || text === '2') return 'Tarde';
  return 'Mañana';
};

const evaluateWorkerDraft = (
  draft: Pick<WorkerImportRow, 'id' | 'index' | 'rawName' | 'rawRut' | 'rawSection' | 'rawJobTitle' | 'rawShift' | 'rawHireDate'>,
  existingRuts: Set<string>,
  seen: Set<string>,
  rutColumnMissing = false
): WorkerImportRow => {
  const rawName = draft.rawName.trim();
  const rawRut = draft.rawRut.trim();
  const rawSection = draft.rawSection.trim() || 'Sin Sección';
  const rawJobTitle = (draft.rawJobTitle ?? '').trim();
  const rawShift = (draft.rawShift ?? '').trim();
  const rawHireDate = (draft.rawHireDate ?? '').trim();

  const errors: string[] = [];
  const clean = cleanRut(rawRut);
  if (!rawName) errors.push('Nombre vacío');
  else if (rawName.length < 4) errors.push('Nombre muy corto (mín. 4 caracteres)');
  if (rutColumnMissing) errors.push('Columna RUT no asignada');
  else if (!rawRut) errors.push('RUT vacío');
  else if (getRutError(rawRut)) errors.push('RUT inválido');
  else if (existingRuts.has(clean)) errors.push('RUT ya existe en la base');
  else if (seen.has(clean)) errors.push('RUT duplicado en el archivo');

  let parsedHireDate = toKey(new Date());
  if (rawHireDate) {
    const dk = parseExcelDate(rawHireDate);
    if (!dk) errors.push('Fecha contrato inválida');
    else if (dk > toKey(new Date())) errors.push('Fecha contrato futura');
    else parsedHireDate = dk;
  }

  if (rawShift && isForbiddenShiftValue(rawShift)) {
    errors.push('Turno TOD prohibido; usa A, B, C o D y jornada Mañana/Tarde/Noche');
  }
  if (clean && !errors.includes('RUT duplicado en el archivo')) seen.add(clean);

  return {
    kind: 'worker',
    id: draft.id,
    index: draft.index,
    rawName,
    rawRut,
    rawSection,
    rawJobTitle,
    rawShift,
    rawHireDate,
    status: errors.length === 0 ? 'valid' : 'error',
    errors,
    parsedWorker: errors.length === 0 ? {
      name: rawName,
      rut: formatRut(rawRut),
      section: rawSection,
      active: true,
      jobTitle: rawJobTitle || 'Importado',
      hireDate: parsedHireDate,
      shift: parseShiftValue(rawShift),
    } : undefined,
  };
};

const evaluateAttendanceDraft = (
  draft: Pick<AttendanceImportRow, 'id' | 'index' | 'rawName' | 'rawRut' | 'rawDate' | 'rawStatus' | 'rawComment' | 'workerId'>,
  workerIndex: WorkerIndex,
  workersById: Map<string, Worker>,
  options: { dateColumnMissing?: boolean; statusColumnMissing?: boolean } = {}
): AttendanceImportRow => {
  const rawName = draft.rawName.trim();
  const rawRut = draft.rawRut.trim();
  const rawDate = draft.rawDate.trim();
  const rawStatus = draft.rawStatus.trim();
  const rawComment = (draft.rawComment ?? '').trim();

  const errors: string[] = [];
  const dateKey = parseExcelDate(rawDate);
  const parsedStatus = parseStatus(rawStatus);
  const official = parsedStatus ? resolveOfficialImportCode(rawStatus, parsedStatus, rawComment) : null;
  const matched = (draft.workerId ? workersById.get(draft.workerId) : undefined)
    ?? matchWorkerWithIndex(rawRut, rawName, workerIndex);

  if (!matched) errors.push('Trabajador no encontrado (RUT/nombre)');
  if (options.dateColumnMissing) errors.push('Columna fecha no asignada');
  else if (!dateKey) errors.push('Fecha inválida');
  if (options.statusColumnMissing) errors.push('Columna tipo/estado no asignada');
  else if (!parsedStatus) errors.push('Tipo de ausencia no reconocido');

  return {
    kind: 'attendance',
    id: draft.id,
    index: draft.index,
    rawName: rawName || matched?.name || '',
    rawRut: rawRut || matched?.rut || '',
    rawDate,
    rawStatus,
    rawComment: rawComment || undefined,
    dateKey: dateKey ?? undefined,
    parsedStatus: parsedStatus ?? undefined,
    typeCode: official?.typeCode,
    originalCode: official?.originalCode,
    workerId: matched?.id,
    workerName: matched?.name,
    status: errors.length === 0 ? 'valid' : 'error',
    errors,
  };
};

/** Revalida filas editadas manualmente dentro de la aplicación sin volver a leer el archivo. */
export const revalidateRows = (rows: ImportRow[], mode: ImportMode, workers: Worker[]): ImportAnalysis => {
  if (mode === 'workers') {
    const existingRuts = new Set(workers.map(w => cleanRut(w.rut)));
    const seen = new Set<string>();
    const validated = rows
      .filter((r): r is WorkerImportRow => r.kind === 'worker')
      .map(r => evaluateWorkerDraft(r, existingRuts, seen));
    return {
      kind: 'workers',
      rows: validated,
      valid: validated.filter(r => r.status === 'valid').length,
      error: validated.filter(r => r.status === 'error').length,
      wideFormat: false,
    };
  }

  const workerIndex = buildWorkerIndex(workers);
  const workersById = new Map(workers.map(w => [w.id, w]));
  const validated = rows
    .filter((r): r is AttendanceImportRow => r.kind === 'attendance')
    .map(r => evaluateAttendanceDraft(r, workerIndex, workersById));

  const seenKeys = new Set<string>();
  validated.forEach(row => {
    if (row.status !== 'valid' || !row.workerId || !row.dateKey) return;
    const key = `${row.workerId}|${row.dateKey}`;
    if (seenKeys.has(key)) {
      row.status = 'error';
      row.errors.push('Duplicado en el archivo (misma persona y fecha)');
    } else {
      seenKeys.add(key);
    }
  });

  return {
    kind: 'attendance',
    rows: validated,
    valid: validated.filter(r => r.status === 'valid').length,
    error: validated.filter(r => r.status === 'error').length,
    wideFormat: false,
  };
};

export const analyzeRows = ({ headers, rows, mapping, mode, workers, headerRowIndex = 0, periodHint, defaultSection }: AnalyzeParams): ImportAnalysis => {
  let sequence = 0;
  const nextId = (prefix: string) => `${prefix}-${++sequence}`;
  const rowOffset = headerRowIndex + 2;

  if (mode === 'workers') {
    const existingRuts = new Set(workers.map(w => cleanRut(w.rut)));
    const seen = new Set<string>();
    const result: WorkerImportRow[] = [];
    const colJob = mapping.jobTitle ?? NO_COLUMN;
    const colShift = mapping.shift ?? NO_COLUMN;
    const colHire = mapping.hireDate ?? NO_COLUMN;

    rows.forEach((row, i) => {
      const rawName = mapping.name !== NO_COLUMN ? String(cell(row, mapping.name) ?? '').trim() : '';
      const rawRut = mapping.rut !== NO_COLUMN ? String(cell(row, mapping.rut) ?? '').trim() : '';
      const rawSection = mapping.section !== NO_COLUMN
        ? String(cell(row, mapping.section) ?? '').trim()
        : (defaultSection ?? '');
      const rawJobTitle = colJob !== NO_COLUMN ? String(cell(row, colJob) ?? '').trim() : '';
      const rawShift = colShift !== NO_COLUMN ? String(cell(row, colShift) ?? '').trim() : '';
      const rawHireVal = colHire !== NO_COLUMN ? cell(row, colHire) : '';
      const rawHireDate = rawHireVal instanceof Date
        ? toKey(rawHireVal)
        : (typeof rawHireVal === 'number' ? (parseExcelDate(rawHireVal) ?? String(rawHireVal)) : String(rawHireVal ?? '').trim());

      if (!rawName && !rawRut) return;

      result.push(
        evaluateWorkerDraft(
          {
            id: nextId('w'),
            index: i + rowOffset,
            rawName,
            rawRut,
            rawSection,
            rawJobTitle,
            rawShift,
            rawHireDate,
          },
          existingRuts,
          seen,
          mapping.rut === NO_COLUMN
        )
      );
    });

    return {
      kind: 'workers',
      rows: result,
      valid: result.filter(r => r.status === 'valid').length,
      error: result.filter(r => r.status === 'error').length,
      wideFormat: false,
    };
  }

  // --- Asistencia / ausencias ---
  const workerIndex = buildWorkerIndex(workers);
  const workersById = new Map(workers.map(w => [w.id, w]));
  const dateColumns = dateColumnsOf(headers, periodHint);
  const wideFormat =
    mapping.date === NO_COLUMN &&
    (mapping.status === NO_COLUMN || isAggregateSummaryHeader(headers[mapping.status] ?? '')) &&
    dateColumns.length >= 2;
  const colComment = mapping.comment ?? NO_COLUMN;
  const result: AttendanceImportRow[] = [];

  rows.forEach((row, i) => {
    const rawName = mapping.name !== NO_COLUMN ? String(cell(row, mapping.name) ?? '').trim() : '';
    const rawRut = mapping.rut !== NO_COLUMN ? String(cell(row, mapping.rut) ?? '').trim() : '';
    const rawComment = colComment !== NO_COLUMN ? String(cell(row, colComment) ?? '').trim() : '';

    if (wideFormat) {
      if (!rawName && !rawRut) return;
      if (!rawRut && (/^(total|subtotal|promedio|resumen|criterios?|leyenda|filtro)\b/i.test(normalize(rawName)) || /^\d+$/.test(rawName))) {
        return;
      }
      const matched = matchWorkerWithIndex(rawRut, rawName, workerIndex);
      let emittedForWorker = 0;

      dateColumns.forEach(column => {
        const rawValue = cell(row, column);
        const rawStatus = String(rawValue ?? '').trim();
        const normStatus = normalize(rawStatus);
        if (!rawStatus || rawStatus === '-' || rawStatus === '—' || rawStatus === '*' || rawStatus === '/' || normStatus === 'n/a') {
          return;
        }
        if (/^\d+([.,]\d+)?%?$/.test(rawStatus)) return; // totales, porcentajes u horas
        const dateKey = (parseExcelDate(headers[column]) ?? parseDayNumberHeader(headers[column], periodHint))!;
        const parsed = parseStatus(rawValue);
        const official = parsed ? resolveOfficialImportCode(rawStatus, parsed, rawComment) : null;
        emittedForWorker++;

        if (!matched) {
          result.push({
            kind: 'attendance',
            id: nextId('a'),
            index: i + rowOffset,
            rawName,
            rawRut,
            rawDate: dateKey,
            rawStatus,
            rawComment: rawComment || undefined,
            dateKey,
            parsedStatus: parsed ?? undefined,
            typeCode: official?.typeCode,
            originalCode: official?.originalCode,
            status: 'error',
            errors: parsed ? ['Trabajador no encontrado (RUT/nombre)'] : ['Trabajador no encontrado (RUT/nombre)', `Tipo no reconocido: "${rawStatus}"`],
          });
          return;
        }

        if (!parsed) {
          result.push({
            kind: 'attendance', id: nextId('a'), index: i + rowOffset,
            rawName: matched.name, rawRut: matched.rut, rawDate: dateKey, rawStatus,
            rawComment: rawComment || undefined,
            dateKey, workerId: matched.id, workerName: matched.name,
            status: 'error', errors: [`Tipo no reconocido: "${rawStatus}"`],
          });
          return;
        }
        result.push({
          kind: 'attendance', id: nextId('a'), index: i + rowOffset,
          rawName: matched.name, rawRut: matched.rut, rawDate: dateKey, rawStatus,
          rawComment: rawComment || undefined,
          dateKey, parsedStatus: parsed, typeCode: official?.typeCode, originalCode: official?.originalCode,
          workerId: matched.id, workerName: matched.name,
          status: 'valid', errors: [],
        });
      });

      if (!matched && emittedForWorker === 0) {
        result.push({
          kind: 'attendance', id: nextId('a'), index: i + rowOffset,
          rawName, rawRut, rawDate: '', rawStatus: '', rawComment: rawComment || undefined,
          status: 'error', errors: ['Trabajador no encontrado (RUT/nombre)'],
        });
      }
      return;
    }

    const rawDateValue = mapping.date !== NO_COLUMN ? cell(row, mapping.date) : '';
    const rawStatusValue = mapping.status !== NO_COLUMN ? cell(row, mapping.status) : '';
    const rawDate = rawDateValue instanceof Date
      ? toKey(rawDateValue)
      : (typeof rawDateValue === 'number' ? (parseExcelDate(rawDateValue) ?? String(rawDateValue)) : String(rawDateValue ?? '').trim());
    const rawStatus = String(rawStatusValue ?? '').trim();
    if (!rawName && !rawRut && !rawDate && !rawStatus) return;

    result.push(
      evaluateAttendanceDraft(
        {
          id: nextId('a'),
          index: i + rowOffset,
          rawName,
          rawRut,
          rawDate,
          rawStatus,
          rawComment,
        },
        workerIndex,
        workersById,
        {
          dateColumnMissing: mapping.date === NO_COLUMN,
          statusColumnMissing: mapping.status === NO_COLUMN,
        }
      )
    );
  });

  // Duplicados (misma persona y fecha): se conserva el primero.
  const seenKeys = new Set<string>();
  result.forEach(row => {
    if (row.status !== 'valid' || !row.workerId || !row.dateKey) return;
    const key = `${row.workerId}|${row.dateKey}`;
    if (seenKeys.has(key)) {
      row.status = 'error';
      row.errors.push('Duplicado en el archivo (misma persona y fecha)');
    } else {
      seenKeys.add(key);
    }
  });

  return {
    kind: 'attendance',
    rows: result,
    valid: result.filter(r => r.status === 'valid').length,
    error: result.filter(r => r.status === 'error').length,
    wideFormat,
  };
};
