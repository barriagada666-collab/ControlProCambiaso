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
  date: ['fecha', 'dia', 'day', 'date', 'jornada', 'periodo'],
  status: ['tipo', 'estado', 'ausencia', 'motivo', 'asistencia', 'novedad', 'evento', 'justificacion'],
};

export const guessColumn = (headers: string[], field: ImportField): number => {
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
export const findHeaderRow = (rows: unknown[][]): number => {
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
  const text = normalize(value);
  if (!text) return null;

  if (text === 'pp' || text.includes('presente con permiso')) return AttendanceStatus.PRESENT;
  // Evaluar negaciones y causales específicas antes de coincidencias positivas genéricas.
  if (includesAny(text, ['no asistio', 'no se present', 'no presente', 'ausente', 'absent', 'inasistencia', 'ausencia', 'falta', 'suspend', 'suspension', 'retiro'])) {
    return AttendanceStatus.ABSENT;
  }
  if (includesAny(text, ['atraso', 'tarde', 'late', 'retraso', 'tardanza'])) return AttendanceStatus.LATE;
  if (includesAny(text, ['licencia', 'medica', 'license', 'reposo', 'enfermo', 'enfermedad'])) return AttendanceStatus.LICENSE;
  if (includesAny(text, ['vacacion', 'vacation', 'feriado legal'])) return AttendanceStatus.VACATION;
  if (includesAny(text, ['permiso', 'permit', 'administrativo', 'personal', 'sin goce'])) return AttendanceStatus.PERMIT;
  if (includesAny(text, ['presente', 'asistio', 'present', 'ok', 'trabajado', 'normal'])) return AttendanceStatus.PRESENT;

  // Códigos de planilla (AS/AC/V/PP/AT/PE/L) y de una letra
  if (text === 'as' || text === 'ac' || text === 'a' || text === 'f') return AttendanceStatus.ABSENT;
  if (text === 'at' || text === 't') return AttendanceStatus.LATE;
  if (text === 'pe') return AttendanceStatus.PERMIT;
  if (text === 'l') return AttendanceStatus.LICENSE;
  if (text === 'v') return AttendanceStatus.VACATION;
  if (text === 'p' || text === 'x') return AttendanceStatus.PRESENT;
  return null;
};

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
  [AttendanceStatus.PRESENT]: 'Presente',
  [AttendanceStatus.ABSENT]: 'Ausente',
  [AttendanceStatus.LATE]: 'Atraso',
  [AttendanceStatus.LICENSE]: 'Licencia',
  [AttendanceStatus.VACATION]: 'Vacaciones',
  [AttendanceStatus.PERMIT]: 'Permiso',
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
  headerRowIndex?: number;
}

export const analyzeRows = ({ headers, rows, mapping, mode, workers, headerRowIndex = 0 }: AnalyzeParams): ImportAnalysis => {
  let sequence = 0;
  const nextId = (prefix: string) => `${prefix}-${++sequence}`;
  const rowOffset = headerRowIndex + 2;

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
      else if (rawName.length < 4) errors.push('Nombre muy corto (mín. 4 caracteres)');
      if (mapping.rut === NO_COLUMN) errors.push('Columna RUT no asignada');
      else if (!rawRut) errors.push('RUT vacío');
      else if (getRutError(rawRut)) errors.push('RUT inválido');
      else if (existingRuts.has(clean)) errors.push('RUT ya existe en la base');
      else if (seen.has(clean)) errors.push('RUT duplicado en el archivo');
      if (clean && !errors.includes('RUT duplicado en el archivo')) seen.add(clean);

      result.push({
        kind: 'worker',
        id: nextId('w'),
        index: i + rowOffset,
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
          hireDate: toKey(new Date()),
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
  const workerIndex = buildWorkerIndex(workers);
  const dateColumns = dateColumnsOf(headers);
  const wideFormat = mapping.date === NO_COLUMN && mapping.status === NO_COLUMN && dateColumns.length >= 2;
  const result: AttendanceImportRow[] = [];

  rows.forEach((row, i) => {
    const rawName = mapping.name !== NO_COLUMN ? String(cell(row, mapping.name) ?? '').trim() : '';
    const rawRut = mapping.rut !== NO_COLUMN ? String(cell(row, mapping.rut) ?? '').trim() : '';

    if (wideFormat) {
      const matched = matchWorkerWithIndex(rawRut, rawName, workerIndex);
      if (!matched) {
        if (rawName || rawRut) {
          result.push({
            kind: 'attendance', id: nextId('a'), index: i + rowOffset,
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
            kind: 'attendance', id: nextId('a'), index: i + rowOffset,
            rawName: matched.name, rawRut: matched.rut, rawDate: dateKey, rawStatus,
            dateKey, workerId: matched.id, workerName: matched.name,
            status: 'error', errors: [`Tipo no reconocido: "${rawStatus}"`],
          });
          return;
        }
        result.push({
          kind: 'attendance', id: nextId('a'), index: i + rowOffset,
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
    const matched = matchWorkerWithIndex(rawRut, rawName, workerIndex);

    if (!matched) errors.push('Trabajador no encontrado (RUT/nombre)');
    if (mapping.date === NO_COLUMN) errors.push('Columna fecha no asignada');
    else if (!dateKey) errors.push('Fecha inválida');
    if (mapping.status === NO_COLUMN) errors.push('Columna tipo/estado no asignada');
    else if (!parsedStatus) errors.push('Tipo de ausencia no reconocido');

    result.push({
      kind: 'attendance', id: nextId('a'), index: i + rowOffset,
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
