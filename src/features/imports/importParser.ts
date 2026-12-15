import { AttendanceStatus, Worker } from '../../types/domain';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';

export type ImportMode = 'workers' | 'attendance';
export type ImportField = 'name' | 'rut' | 'section' | 'date' | 'status';

export interface ColumnMapping {
  name: number;
  rut: number;
  section: number;
  date: number;
  status: number;
}

export interface WorkerImportRow {
  kind: 'worker';
  id: string;
  index: number;
  rawName: string;
  rawRut: string;
  rawSection: string;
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
  dateKey?: string;
  parsedStatus?: AttendanceStatus;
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
}

export const NO_COLUMN = -1;

// ---------------------------------------------------------------------------
// Normalización y detección de columnas
// ---------------------------------------------------------------------------

const normalize = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

const includesAny = (haystack: string, words: string[]): boolean =>
  words.some(word => haystack.includes(word));

const HEADER_HINTS: Record<ImportField, string[]> = {
  name: ['trabajador', 'nombre', 'empleado', 'funcionario', 'persona', 'colaborador', 'apellido'],
  rut: ['rut', 'run', 'dni', 'cedula', 'identificacion', 'documento'],
  section: ['seccion', 'area', 'departamento', 'unidad', 'gerencia', 'planta', 'faena', 'ubicacion'],
  date: ['fecha', 'dia', 'day', 'date', 'jornada', 'periodo'],
  status: ['tipo', 'estado', 'ausencia', 'motivo', 'asistencia', 'novedad', 'evento', 'justificacion'],
};

const guessColumn = (headers: string[], field: ImportField): number => {
  const normalized = headers.map(normalize);
  const words = HEADER_HINTS[field];
  const exact = normalized.findIndex(h => words.some(w => h === w));
  if (exact !== NO_COLUMN) return exact;
  return normalized.findIndex(h => includesAny(h, words));
};

export const guessMapping = (headers: string[]): ColumnMapping => ({
  name: guessColumn(headers, 'name'),
  rut: guessColumn(headers, 'rut'),
  section: guessColumn(headers, 'section'),
  date: guessColumn(headers, 'date'),
  status: guessColumn(headers, 'status'),
});

/** Busca la fila real de encabezados: los archivos suelen traer títulos arriba. */
const findHeaderRow = (rows: unknown[][]): number => {
  const limit = Math.min(rows.length, 15);
  let best = 0;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cells = (rows[i] ?? []).map(normalize).filter(Boolean);
    if (!cells.length) continue;
    const groups = new Set<ImportField>();
    cells.forEach(cell => {
      (Object.keys(HEADER_HINTS) as ImportField[]).forEach(field => {
        if (HEADER_HINTS[field].some(word => cell.includes(word))) groups.add(field);
      });
    });
    if (groups.size > bestScore) {
      best = i;
      bestScore = groups.size;
    }
  }
  return bestScore >= 2 ? best : 0;
};

// ---------------------------------------------------------------------------
// Lectura de hojas
// ---------------------------------------------------------------------------

/** Parser CSV propio: detecta delimitador y respeta comillas. No convierte tipos. */
export const parseCsv = (text: string): string[][] => {
  const sample = text.split(/\r?\n/).slice(0, 5).join('\n');
  const candidates = [',', ';', '\t', '|'];
  const counts = candidates.map(delimiter => ({ delimiter, count: sample.split(delimiter).length - 1 }));
  counts.sort((a, b) => b.count - a.count);
  const delimiter = counts[0].count > 0 ? counts[0].delimiter : ',';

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

/** Limpia filas vacías, detecta encabezados y ancho de columnas. */
export const prepareSheet = (matrix: unknown[][]): SheetData => {
  const clean = matrix.filter(row => Array.isArray(row) && row.some(v => String(v ?? '').trim() !== ''));
  if (clean.length < 2) throw new Error('El archivo está vacío o no tiene datos.');

  const headerRowIndex = findHeaderRow(clean);
  const width = clean.reduce((max, row) => Math.max(max, row.length), 0);
  const headers = Array.from({ length: width }, (_, i) => {
    const header = String(clean[headerRowIndex]?.[i] ?? '').trim();
    return header || `Columna ${i + 1}`;
  });
  const rows = clean.slice(headerRowIndex + 1);
  if (!rows.length) throw new Error('El archivo solo contiene encabezados.');
  return { headers, rows, headerRowIndex };
};

// ---------------------------------------------------------------------------
// Fechas
// ---------------------------------------------------------------------------

const MONTHS_ES: Record<string, number> = {
  ene: 0, enero: 0, feb: 1, febrero: 1, mar: 2, marzo: 2, abr: 3, abril: 3,
  may: 4, mayo: 4, jun: 5, junio: 5, jul: 6, julio: 6, ago: 7, agosto: 7,
  sep: 8, septiembre: 8, set: 8, oct: 9, octubre: 9, nov: 10, noviembre: 10,
  dic: 11, diciembre: 11,
};

const toKey = (date: Date): string => {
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

  let match = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})/.exec(text);
  if (match) return validKey(Number(match[1]), Number(match[2]), Number(match[3]));

  match = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(text);
  if (match) {
    const year = match[3].length === 2
      ? (Number(match[3]) > 50 ? 1900 + Number(match[3]) : 2000 + Number(match[3]))
      : Number(match[3]);
    return validKey(year, Number(match[2]), Number(match[1]));
  }

  const normalized = normalize(text);
  const monthMatch = normalized.match(/(\d{1,2})\s*(?:de\s*)?([a-z]+)(?:\s*(?:de\s*)?(\d{2,4}))?/);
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

  // Último recurso: parseo nativo (ISO con hora, etc.)
  if (text.length >= 8) {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) return validKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }
  return null;
};

// ---------------------------------------------------------------------------
// Estados / tipos de ausencia
// ---------------------------------------------------------------------------

export const parseStatus = (value: unknown): AttendanceStatus | null => {
  const text = normalize(value);
  if (!text) return null;
  if (includesAny(text, ['presente', 'asistio', 'present', 'ok', 'trabajado', 'normal'])) return AttendanceStatus.PRESENT;
  // "con aviso"/"justificado" antes de la ausencia genérica: "ausente con aviso" contiene "ausente"
  if (includesAny(text, ['con aviso', 'justificad'])) return AttendanceStatus.ABSENT_WITH_NOTICE;
  if (includesAny(text, ['ausente', 'absent', 'inasistencia', 'falta', 'no asistio', 'no se present', 'suspend', 'suspension', 'sin aviso'])) return AttendanceStatus.ABSENT;
  if (includesAny(text, ['atraso', 'tarde', 'late', 'retraso', 'tardanza'])) return AttendanceStatus.LATE;
  if (includesAny(text, ['retiro', 'retira'])) return AttendanceStatus.PERMIT;
  if (includesAny(text, ['licencia', 'medica', 'license', 'reposo', 'enfermo', 'enfermedad'])) return AttendanceStatus.LICENSE;
  if (includesAny(text, ['feriado', 'festivo', 'holiday'])) return AttendanceStatus.HOLIDAY;
  if (includesAny(text, ['vacacion', 'vacation'])) return AttendanceStatus.VACATION;
  if (includesAny(text, ['permiso', 'permit', 'administrativo', 'personal', 'sin goce'])) return AttendanceStatus.PERMIT;
  if (includesAny(text, ['libre', 'descanso', 'free'])) return AttendanceStatus.FREE;
  if (text.includes('ausencia')) return AttendanceStatus.ABSENT;

  // Códigos de planilla (SELLADO / EXTRUSIÓN / carta Gantt)
  const code = text.replace(/[\s.]+/g, '');
  switch (code) {
    case 'as':
    case 'a':
    case 'f':
      return AttendanceStatus.ABSENT;
    case 'ac':
      return AttendanceStatus.ABSENT_WITH_NOTICE;
    case 'pp':
    case 'pe':
    case 'cp':
    case 'c/p':
    case 'p/p':
      return AttendanceStatus.PERMIT;
    case 'at':
    case 't':
      return AttendanceStatus.LATE;
    case 'p':
    case 'x':
      return AttendanceStatus.PRESENT;
    case 'l':
    case 'lm':
    case 'l/m':
      return AttendanceStatus.LICENSE;
    case 'lib':
      return AttendanceStatus.FREE;
    case 'fe':
      return AttendanceStatus.HOLIDAY;
    case 'v':
    case 'vac':
      return AttendanceStatus.VACATION;
    default:
      return null;
  }
};

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  [AttendanceStatus.PRESENT]: 'Presente',
  [AttendanceStatus.ABSENT_WITH_NOTICE]: 'Ausente con aviso',
  [AttendanceStatus.ABSENT]: 'Ausente',
  [AttendanceStatus.LATE]: 'Atraso',
  [AttendanceStatus.PERMIT]: 'Permiso',
  [AttendanceStatus.LICENSE]: 'Licencia',
  [AttendanceStatus.FREE]: 'Día libre',
  [AttendanceStatus.HOLIDAY]: 'Feriado',
  [AttendanceStatus.VACATION]: 'Vacaciones',
};

export const statusLabel = (status: AttendanceStatus): string => STATUS_LABELS[status] ?? status;

/**
 * Comentario a guardar al importar. Solo se agrega cuando aporta información:
 * un Ausente con comentario se muestra como AC y un Presente con comentario como PP
 * en la carta Gantt, así que no se inventa un comentario para AS.
 */
export const buildImportComment = (status: AttendanceStatus, rawStatus: string): string | undefined => {
  const raw = normalize(rawStatus);
  if (!raw) return undefined;
  if (status === AttendanceStatus.PRESENT) {
    return raw === 'pp' || raw.includes('permiso') ? `Importado: ${rawStatus}` : undefined;
  }
  if (status === AttendanceStatus.ABSENT) {
    return raw === 'ac' || raw.includes('aviso') || raw.includes('justific') ? `Importado: ${rawStatus}` : undefined;
  }
  return `Importado: ${rawStatus}`;
};

// ---------------------------------------------------------------------------
// Coincidencia de trabajadores
// ---------------------------------------------------------------------------

/** RUT exacto → nombre exacto → similitud por tokens (nombres invertidos, sin RUT). */
export const matchWorker = (rawRut: string, rawName: string, workers: Worker[]): Worker | undefined => {
  const clean = cleanRut(rawRut);
  if (clean) {
    const byRut = workers.find(w => cleanRut(w.rut) === clean);
    if (byRut) return byRut;
  }
  const name = normalize(rawName);
  if (!name) return undefined;
  const exact = workers.find(w => normalize(w.name) === name);
  if (exact) return exact;

  const tokens = name.split(/\s+/).filter(t => t.length > 2);
  if (!tokens.length) return undefined;
  let best: Worker | undefined;
  let bestScore = 0;
  for (const worker of workers) {
    const workerName = normalize(worker.name);
    const score = tokens.filter(token => workerName.includes(token)).length;
    if (score > bestScore) {
      bestScore = score;
      best = worker;
    }
  }
  return best && (bestScore >= 2 || (tokens.length === 1 && bestScore === 1)) ? best : undefined;
};

// ---------------------------------------------------------------------------
// Análisis
// ---------------------------------------------------------------------------

export const dateColumnsOf = (headers: string[]): number[] =>
  headers.reduce<number[]>((acc, header, index) => {
    if (parseExcelDate(header)) acc.push(index);
    return acc;
  }, []);

export const suggestMode = (mapping: ColumnMapping, headers: string[]): ImportMode => {
  const wide = dateColumnsOf(headers).length >= 2;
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
}

export const analyzeRows = ({ headers, rows, mapping, mode, workers }: AnalyzeParams): ImportAnalysis => {
  let sequence = 0;
  const nextId = (prefix: string) => `${prefix}-${++sequence}`;

  if (mode === 'workers') {
    const existingRuts = new Set(workers.map(w => cleanRut(w.rut)));
    const seen = new Set<string>();
    const result: WorkerImportRow[] = [];

    rows.forEach((row, i) => {
      const rawName = mapping.name !== NO_COLUMN ? String(cell(row, mapping.name) ?? '').trim() : '';
      const rawRut = mapping.rut !== NO_COLUMN ? String(cell(row, mapping.rut) ?? '').trim() : '';
      const rawSection = mapping.section !== NO_COLUMN ? String(cell(row, mapping.section) ?? '').trim() : '';
      if (!rawName && !rawRut) return;

      const errors: string[] = [];
      const clean = cleanRut(rawRut);
      if (!rawName) errors.push('Nombre vacío');
      else if (rawName.length < 3) errors.push('Nombre muy corto');
      if (mapping.rut === NO_COLUMN) errors.push('Columna RUT no asignada');
      else if (!rawRut) errors.push('RUT vacío');
      else if (getRutError(rawRut)) errors.push('RUT inválido');
      else if (existingRuts.has(clean)) errors.push('RUT ya existe en la base');
      else if (seen.has(clean)) errors.push('RUT duplicado en el archivo');
      if (clean && !errors.includes('RUT duplicado en el archivo')) seen.add(clean);

      result.push({
        kind: 'worker',
        id: nextId('w'),
        index: i + 2,
        rawName,
        rawRut,
        rawSection: rawSection || 'Sin Sección',
        status: errors.length === 0 ? 'valid' : 'error',
        errors,
        parsedWorker: errors.length === 0 ? {
          name: rawName,
          rut: formatRut(rawRut),
          section: rawSection || 'Sin Sección',
          active: true,
          jobTitle: 'Importado',
          hireDate: new Date().toISOString().split('T')[0],
          shift: 'Mañana',
        } : undefined,
      });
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
  const dateColumns = dateColumnsOf(headers);
  const wideFormat = mapping.date === NO_COLUMN && mapping.status === NO_COLUMN && dateColumns.length >= 2;
  const result: AttendanceImportRow[] = [];

  rows.forEach((row, i) => {
    const rawName = mapping.name !== NO_COLUMN ? String(cell(row, mapping.name) ?? '').trim() : '';
    const rawRut = mapping.rut !== NO_COLUMN ? String(cell(row, mapping.rut) ?? '').trim() : '';

    if (wideFormat) {
      const matched = matchWorker(rawRut, rawName, workers);
      if (!matched) {
        if (rawName || rawRut) {
          result.push({
            kind: 'attendance', id: nextId('a'), index: i + 2,
            rawName, rawRut, rawDate: '', rawStatus: '',
            status: 'error', errors: ['Trabajador no encontrado (RUT/nombre)'],
          });
        }
        return;
      }
      dateColumns.forEach(column => {
        const rawValue = cell(row, column);
        const rawStatus = String(rawValue ?? '').trim();
        if (!rawStatus || rawStatus === '-' || rawStatus === '—') return;
        const parsed = parseStatus(rawValue);
        const dateKey = parseExcelDate(headers[column])!;
        if (!parsed) {
          if (/^\d+([.,]\d+)?$/.test(rawStatus)) return; // totales u horas
          result.push({
            kind: 'attendance', id: nextId('a'), index: i + 2,
            rawName: matched.name, rawRut: matched.rut, rawDate: dateKey, rawStatus,
            dateKey, workerId: matched.id, workerName: matched.name,
            status: 'error', errors: [`Tipo no reconocido: "${rawStatus}"`],
          });
          return;
        }
        result.push({
          kind: 'attendance', id: nextId('a'), index: i + 2,
          rawName: matched.name, rawRut: matched.rut, rawDate: dateKey, rawStatus,
          dateKey, parsedStatus: parsed, workerId: matched.id, workerName: matched.name,
          status: 'valid', errors: [],
        });
      });
      return;
    }

    const rawDateValue = mapping.date !== NO_COLUMN ? cell(row, mapping.date) : '';
    const rawStatusValue = mapping.status !== NO_COLUMN ? cell(row, mapping.status) : '';
    const rawDate = rawDateValue instanceof Date ? toKey(rawDateValue) : String(rawDateValue ?? '').trim();
    const rawStatus = String(rawStatusValue ?? '').trim();
    if (!rawName && !rawRut && !rawDate && !rawStatus) return;

    const errors: string[] = [];
    const dateKey = parseExcelDate(rawDateValue);
    const parsedStatus = parseStatus(rawStatusValue);
    const matched = matchWorker(rawRut, rawName, workers);

    if (!matched) errors.push('Trabajador no encontrado (RUT/nombre)');
    if (mapping.date === NO_COLUMN) errors.push('Columna fecha no asignada');
    else if (!dateKey) errors.push('Fecha inválida');
    if (mapping.status === NO_COLUMN) errors.push('Columna tipo/estado no asignada');
    else if (!parsedStatus) errors.push('Tipo de ausencia no reconocido');

    result.push({
      kind: 'attendance', id: nextId('a'), index: i + 2,
      rawName: rawName || matched?.name || '', rawRut, rawDate, rawStatus,
      dateKey: dateKey ?? undefined,
      parsedStatus: parsedStatus ?? undefined,
      workerId: matched?.id,
      workerName: matched?.name,
      status: errors.length === 0 ? 'valid' : 'error',
      errors,
    });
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
