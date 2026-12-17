import {
  AttendanceCatalogItem,
  AttendanceData,
  AttendanceStatus,
  PlanningBootstrapPayload,
  RotatingShiftCode,
  SubqExtractedRecord,
  Worker,
  WorkScheduleCode,
} from '../../types/domain';
import {
  fallbackOfficialCode,
  normalizeOfficialCode,
  validateCodeWithSchedule,
} from '../../domain/attendanceCatalog';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { isValidDateKey } from '../../utils/dateUtils';
import {
  isForbiddenShiftValue,
  resolveWorkerDaySchedule,
  ROTATING_SHIFT_CODES,
} from '../../utils/scheduleEngine';
import {
  NO_COLUMN,
  dateColumnsOf,
  guessMapping,
  isAggregateSummaryHeader,
  normalize,
  parseDayNumberHeader,
  parseExcelDate,
  prepareSheet,
  suggestMode,
} from './importParser';
import type { LoadedSheetMatrix } from './fileExtractors';

export type ImportClassification =
  | 'VALID'
  | 'NEW'
  | 'DUPLICATE'
  | 'CONFLICT'
  | 'INCOMPLETE'
  | 'REQUIRES_REVIEW';

export interface SmartImportRow {
  id: string;
  lineNumber: number;
  rawLine: string;
  accepted: boolean;
  /** Si el trabajador no existe aún y el usuario aprueba crearlo al confirmar. */
  createNewWorker: boolean;
  modified: boolean;

  workerId?: string;
  workerName: string;
  rawWorkerName: string;
  rut: string;
  rawRut: string;
  section: string;
  department?: string;
  dateKey: string;
  rawDate: string;

  typeCode: string;
  originalCode?: string;
  status: AttendanceStatus;
  scheduleCode?: WorkScheduleCode;
  shiftCode?: RotatingShiftCode | null;
  rawNovelty: string;
  reason: string;
  comment: string;
  documentRef: string;

  classification: ImportClassification;
  proposedAction: string;
  issues: string[];
  suggestions: {
    workerId?: string;
    workerName?: string;
    rut?: string;
    dateKey?: string;
    typeCode?: string;
    section?: string;
  };
  existingConflict?: {
    status: AttendanceStatus;
    typeCode?: string;
    comment?: string;
  };
}

export interface OutlookParseResult {
  rows: SmartImportRow[];
  detectedSection?: string;
  dominantPeriod?: { year: number; month: number };
  summary: Record<ImportClassification, number>;
}

const SHORT_TO_YEAR = (rawYear: string): number => {
  const n = Number(rawYear);
  if (rawYear.length === 2) return n > 50 ? 1900 + n : 2000 + n;
  return n;
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toDateKeySafe = (year: number, month: number, day: number): string | null => {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dk = `${year}-${pad2(month)}-${pad2(day)}`;
  return isValidDateKey(dk) ? dk : null;
};

const expandSmallRange = (fromKey: string, toKey: string, limit = 60): string[] => {
  if (!isValidDateKey(fromKey) || !isValidDateKey(toKey) || fromKey > toKey) return [];
  const [y, m, d] = fromKey.split('-').map(Number);
  let cursor = new Date(y, m - 1, d);
  const out: string[] = [];
  for (let i = 0; i < limit; i++) {
    const key = `${cursor.getFullYear()}-${pad2(cursor.getMonth() + 1)}-${pad2(cursor.getDate())}`;
    out.push(key);
    if (key === toKey) break;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
  }
  return out;
};

/** Distancia de Levenshtein acotada para empatar nombres con pequeños errores tipográficos o signos `?`. */
const levenshtein = (a: string, b: string): number => {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 4) return 99;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const wildcard = a[i - 1] === '?' || b[j - 1] === '?';
      const cost = wildcard || a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
};

const tokenMatchesFuzzy = (a: string, b: string): boolean => {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && levenshtein(a, b) <= 1) return true;
  if (a.includes('?') || b.includes('?')) {
    return a.length === b.length && levenshtein(a, b) === 0;
  }
  return false;
};

interface WorkerMatcher {
  byRut: Map<string, Worker>;
  entries: { worker: Worker; normName: string; compact: string; tokens: string[] }[];
}

const buildWorkerMatcher = (workers: Worker[]): WorkerMatcher => {
  const byRut = new Map<string, Worker>();
  const entries = workers.map(worker => {
    const clean = cleanRut(worker.rut);
    if (clean && !byRut.has(clean)) byRut.set(clean, worker);
    const normName = normalize(worker.name).replace(/[^a-z0-9\s?]/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      worker,
      normName,
      compact: normName.replace(/\s+/g, ''),
      tokens: normName.split(' ').filter(t => t.length >= 2),
    };
  });
  return { byRut, entries };
};

/** Intenta limpiar y reparar formatos de RUT defectuosos comunes en correos (comas, puntos antes del DV, sin guión, etc.). */
const inspectRutCandidate = (raw: string): { formatted: string; clean: string; repaired: boolean; valid: boolean } => {
  const trimmed = raw.trim().replace(/^[\s:;]+|[\s.,;]+$/g, '');
  if (!trimmed) return { formatted: '', clean: '', repaired: false, valid: false };

  const strictClean = cleanRut(trimmed);
  if (strictClean && !getRutError(trimmed)) {
    return { formatted: formatRut(trimmed), clean: strictClean, repaired: false, valid: true };
  }

  // Reparar: "15,067,926-5", "19.728.693.8", "20.724.8339", "10.445.44-8-8", "15.079-567-2"
  const onlyAlnum = trimmed.replace(/[^0-9kK]/g, '').toUpperCase();
  if (onlyAlnum.length >= 8 && onlyAlnum.length <= 9) {
    const body = onlyAlnum.slice(0, -1);
    const dv = onlyAlnum.slice(-1);
    const candidate = `${body}-${dv}`;
    if (!getRutError(candidate)) {
      return {
        formatted: formatRut(candidate),
        clean: cleanRut(candidate),
        repaired: true,
        valid: true,
      };
    }
  }

  return { formatted: trimmed, clean: onlyAlnum, repaired: false, valid: false };
};

const matchWorkerSmart = (
  rawName: string,
  rutInfo: { clean: string; valid: boolean },
  matcher: WorkerMatcher
): { worker?: Worker; matchedBy: 'rut' | 'name' | 'fuzzy' | 'none'; rutMismatch: boolean } => {
  if (rutInfo.clean) {
    const exactRut = matcher.byRut.get(rutInfo.clean);
    if (exactRut) {
      return { worker: exactRut, matchedBy: 'rut', rutMismatch: false };
    }
  }

  const normName = normalize(rawName)
    .replace(/^(sr\.?|sra\.?|don|dona)\s*:?\s*/i, '')
    .replace(/[^a-z0-9\s?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normName) return { matchedBy: 'none', rutMismatch: false };

  const compact = normName.replace(/\s+/g, '');
  for (const entry of matcher.entries) {
    if (entry.normName === normName || entry.compact === compact) {
      return { worker: entry.worker, matchedBy: 'name', rutMismatch: Boolean(rutInfo.clean) };
    }
  }

  const inputTokens = normName.split(' ').filter(t => t.length >= 2);
  if (inputTokens.length === 0) return { matchedBy: 'none', rutMismatch: false };

  let best: Worker | undefined;
  let bestScore = 0;
  let tie = false;

  for (const entry of matcher.entries) {
    let score = 0;
    for (const it of inputTokens) {
      if (entry.tokens.some(et => tokenMatchesFuzzy(it, et))) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry.worker;
      tie = false;
    } else if (score > 0 && score === bestScore) {
      tie = true;
    }
  }

  if (!tie && best && (bestScore >= 2 || (inputTokens.length === 1 && bestScore === 1 && inputTokens[0].length >= 5))) {
    return { worker: best, matchedBy: 'fuzzy', rutMismatch: Boolean(rutInfo.clean) };
  }

  return { matchedBy: 'none', rutMismatch: false };
};

interface ClassifiedNovelty {
  typeCode: string;
  status: AttendanceStatus;
  reason: string;
  comment: string;
  documentRef: string;
  incomplete: boolean;
  needsReview: boolean;
  reviewNote?: string;
}

const extractTimeMention = (raw: string): string => {
  const m = raw.match(/\b(\d{1,2}\s*[:.]\s*\d{2})\s*(?:hrs?|horas?)?/i);
  return m ? m[1].replace(/\s+/g, '') : '';
};

/** Clasifica redacción libre de Outlook en un tipo del catálogo + motivo + observaciones + documento. */
export const classifyNoveltyText = (
  rawTail: string,
  catalog: AttendanceCatalogItem[]
): ClassifiedNovelty & { originalCode?: string } => {
  const cleaned = rawTail.trim().replace(/^[–—\-:;,.\s]+/, '').trim();
  const norm = normalize(cleaned);

  const findCode = (
    preferredCode: string,
    fallbackStatus: AttendanceStatus,
    legacyAliases: string[] = []
  ): { typeCode: string; status: AttendanceStatus; originalCode?: string } => {
    const entry =
      catalog.find(c => c.code.toUpperCase() === preferredCode.toUpperCase() && !c.isHistorical && c.active) ??
      catalog.find(c => c.code.toUpperCase() === preferredCode.toUpperCase()) ??
      legacyAliases.map(a => catalog.find(c => c.code.toUpperCase() === a.toUpperCase())).find(Boolean);
    const normOfficial = normalizeOfficialCode(cleaned);
    return {
      typeCode: entry?.code ?? preferredCode,
      status: entry?.baseStatus ?? fallbackStatus,
      originalCode: normOfficial?.normalizedFromVariant ? normOfficial.originalCode : undefined,
    };
  };

  if (!cleaned) {
    const fb = findCode('PE', AttendanceStatus.PERMIT, ['OTHER', 'PERMIT']);
    return {
      ...fb,
      reason: '',
      comment: '',
      documentRef: '',
      incomplete: true,
      needsReview: true,
      reviewNote: 'Falta indicar la novedad o estado de asistencia',
    };
  }

  // Fragmentos truncados comunes en correos reales: "Se retira a", "c.", "con"
  if (/^(?:se retira a|retiro a|ingresa a|c\.?|con|l\s*\/?)$/i.test(cleaned)) {
    const fb = findCode('PE', AttendanceStatus.PERMIT, ['OTHER', 'PERMIT']);
    return {
      ...fb,
      reason: cleaned,
      comment: cleaned,
      documentRef: '',
      incomplete: true,
      needsReview: true,
      reviewNote: `Texto incompleto o ambiguo ("${cleaned}")`,
    };
  }

  const isIst = /\bist\b/i.test(norm);
  const docRef = isIst ? 'IST' : '';

  // Directo por código oficial o variante histórica exacta (AS, AC, LIB, LIC, L/C, L, P, PP, PE, VAC, V, VA, AT, PC)
  const exactNorm = normalizeOfficialCode(cleaned);
  if (exactNorm) {
    const fb = findCode(exactNorm.officialCode, exactNorm.entry.baseStatus);
    return {
      ...fb,
      originalCode: exactNorm.normalizedFromVariant ? exactNorm.originalCode : undefined,
      reason: exactNorm.entry.name,
      comment: exactNorm.officialCode === 'AS' || exactNorm.officialCode === 'P' || exactNorm.officialCode === 'LIB' ? '' : cleaned,
      documentRef: docRef,
      incomplete: false,
      needsReview: exactNorm.normalizedFromVariant && ['L', 'V'].includes(exactNorm.originalCode.toUpperCase()) ? false : false,
    };
  }

  // Pacto Compensatorio (PC) — NUNCA convertir en LIB, P, VAC o inasistencia
  if (norm.includes('pacto compens') || norm === 'pc' || norm.includes('acuerdo compensatorio')) {
    const fb = findCode('PC', AttendanceStatus.PC);
    return {
      ...fb,
      reason: 'Pacto Compensatorio',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Libre / Descanso programado (LIB) — NUNCA inasistencia
  if (norm === 'lib' || norm === 'libre' || norm.includes('esta libre') || norm.includes('dia libre') || norm.includes('descanso programado')) {
    const fb = findCode('LIB', AttendanceStatus.LIB);
    return {
      ...fb,
      reason: 'Día libre / descanso programado',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Permiso Especial motivos iniciales (Matrimonio, Fallecimiento, Nacimiento de hijo o hija)
  if (norm.includes('matrimonio') || norm.includes('fallecimiento') || norm.includes('fallec') || norm.includes('nacimiento')) {
    const fb = findCode('PE', AttendanceStatus.PERMIT, ['PERMIT']);
    const specificReason = norm.includes('matrimonio')
      ? 'Matrimonio'
      : norm.includes('fallec')
        ? 'Fallecimiento de familiar'
        : 'Nacimiento de hijo o hija';
    return {
      ...fb,
      reason: specificReason,
      comment: cleaned,
      documentRef: docRef,
      incomplete: false,
      needsReview: false,
    };
  }

  // Renuncia / término
  if (norm.includes('renuncio') || norm.includes('renuncia') || norm.includes('finiquit')) {
    const fb = findCode('AS', AttendanceStatus.ABSENT, ['OTHER']);
    return {
      ...fb,
      reason: 'Renuncia informada',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: true,
      reviewNote: 'Informa renuncia — validar baja o continuidad laboral',
    };
  }

  // Vacaciones + variantes V / VA + mezcla ("Vacaciones// Permiso")
  if (/\bvac(?:aciones|acion|\.|,|$)/.test(norm) || norm.startsWith('vac') || norm === 'v' || norm === 'va') {
    const fb = findCode('VAC', AttendanceStatus.VACATION, ['VACATION']);
    const mixed = norm.includes('permiso');
    return {
      ...fb,
      originalCode: (norm === 'v' || norm === 'va') ? cleaned : undefined,
      reason: 'Vacaciones',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: mixed,
      reviewNote: mixed ? 'Menciona Vacaciones y Permiso; confirma la novedad definitiva' : undefined,
    };
  }

  // Licencia médica / L/M / L/C / L / IST
  if (
    /\bl\s*\/\s*[mc](?:edica)?\b/.test(norm) ||
    norm === 'l' ||
    norm === 'lm' ||
    norm === 'lic' ||
    /\blic(?:encia)?\b/.test(norm) ||
    /\benviado a ist\b/.test(norm) ||
    /\bmutual\b|\bachs\b/.test(norm)
  ) {
    const fb = findCode('LIC', AttendanceStatus.LICENSE, ['LICENSE']);
    const isVariant = /^l(?:\s*\/\s*[mc])?$/i.test(cleaned);
    return {
      ...fb,
      originalCode: isVariant ? cleaned : undefined,
      reason: isIst ? 'Licencia médica / Derivado IST' : 'Licencia médica',
      comment: cleaned,
      documentRef: docRef,
      incomplete: false,
      needsReview: false,
    };
  }

  // Retiro anticipado / salida con permiso -> PP (Presente con retiro anticipado o salida con permiso)
  if (
    norm.includes('se retira') ||
    norm.includes('retira a') ||
    norm.includes('salio antes') ||
    norm.includes('retiro anticipado') ||
    /\bsale\b.*\b(?:regresa|ingresa|hrs|horas|\d{1,2}[:.]\d{2})\b/.test(norm)
  ) {
    if (isIst && !norm.includes('se retira')) {
      const fb = findCode('PE', AttendanceStatus.PERMIT, ['PERMIT']);
      return {
        ...fb,
        reason: 'Retiro médico / IST',
        comment: cleaned,
        documentRef: docRef,
        incomplete: false,
        needsReview: false,
      };
    }

    const fb = findCode('PP', AttendanceStatus.PRESENT, ['PRESENT']);
    const timeMention = extractTimeMention(cleaned);
    return {
      ...fb,
      reason: isIst ? 'Retiro médico / IST con permiso' : 'Retiro anticipado / salida con permiso',
      comment: timeMention ? cleaned : `Retiro informado: ${cleaned}`,
      documentRef: docRef,
      incomplete: false,
      needsReview: false,
    };
  }

  // Ingreso tardío / atraso -> AT
  if (
    norm.includes('ingresa a') ||
    /\b(?:a las|hrs|horas)\b.*\d{1,2}[:.]\d{2}/.test(norm) ||
    /^\s*(?:ingresa|llega|a las)\s+\d/.test(norm) ||
    norm.includes('atraso') ||
    norm.includes('atrasad') ||
    norm === 'at' ||
    norm === 'a/t'
  ) {
    const fb = findCode('AT', AttendanceStatus.LATE, ['LATE']);
    return {
      ...fb,
      reason: 'Atraso / Ingreso fuera de horario',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Presente con permiso o retiro anticipado ("P/P", "PP") -> PP
  if (norm === 'p/p' || norm === 'pp' || norm.includes('retiro anticipado') || norm.includes('presente con permiso')) {
    const fb = findCode('PP', AttendanceStatus.PRESENT, ['PRESENT_PERMIT']);
    return { ...fb, reason: 'Presente con retiro / permiso', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }

  // Cambio de turno ("C/T", "CT") -> Presente (P) con observación
  if (norm === 'c/t' || norm === 'ct' || norm === 'c / t' || norm.includes('cambio de turno')) {
    const fb = findCode('P', AttendanceStatus.PRESENT, ['PRESENT']);
    return { ...fb, reason: 'Cambio de turno', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }

  // Ausente con aviso ("avisó que no asistirá", "Ausente c/aviso", "C / Permiso") -> AC o PE
  if (
    !norm.includes('sin aviso') &&
    !norm.includes('s/aviso') &&
    !norm.includes('s / aviso') &&
    !norm.includes('s/a') &&
    (
      ((norm.includes('ausente') || norm.includes('no asist') || norm.startsWith('c /') || norm.startsWith('c/')) &&
        (norm.includes('c/aviso') || norm.includes('c / aviso') || norm.includes('con aviso') || norm.includes('c/a') || norm.includes('aviso') || norm.includes('enferm'))) ||
      norm.includes('c / permiso') ||
      norm.includes('c/permiso') ||
      norm === 'c/p' ||
      norm === 'cp'
    )
  ) {
    if (norm.includes('c / permiso') || norm.includes('c/permiso') || norm === 'c/p' || norm === 'cp') {
      const fb = findCode('PE', AttendanceStatus.PERMIT, ['PERMIT']);
      return { ...fb, reason: 'Permiso Especial / Con permiso', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
    }
    const fb = findCode('AC', AttendanceStatus.ABSENT, ['ABSENT_JUSTIFIED']);
    return {
      ...fb,
      reason: norm.includes('enferm') ? 'Ausente con aviso (Enfermo)' : 'Ausente con aviso',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Permiso administrativo / especial explícito -> PE
  if (/\bpermiso\b/.test(norm) || norm === 'pa' || norm === 'pe') {
    const fb = findCode('PE', AttendanceStatus.PERMIT, ['PERMIT']);
    return { ...fb, reason: 'Permiso Especial / Administrativo', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }

  // Ausente sin aviso / falta / S/Aviso / Ausente genérico -> AS
  if (
    norm.includes('s / aviso') ||
    norm.includes('s/aviso') ||
    norm.includes('sin aviso') ||
    norm === 's/a' ||
    norm.includes('falta al turno') ||
    norm.includes('ausente') ||
    norm === 'as' ||
    norm === 'a'
  ) {
    const fb = findCode('AS', AttendanceStatus.ABSENT, ['ABSENT']);
    return {
      ...fb,
      reason: norm.includes('sin aviso') || norm.includes('s/a') || norm.includes('s /') ? 'Ausente sin aviso' : 'Ausente sin aviso',
      comment: norm.includes('aviso') ? cleaned : (norm === 'ausente' || norm === 'ausente.' ? '' : cleaned),
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Presente normal explícito -> P
  if (norm.includes('asistio normalmente') || norm.includes('presente') || norm === 'p') {
    const fb = findCode('P', AttendanceStatus.PRESENT, ['PRESENT']);
    return { ...fb, reason: 'Asistencia normal', comment: '', documentRef: '', incomplete: false, needsReview: false };
  }

  // Coincidencia contra tipos activos personalizados definidos en catálogo
  for (const cat of catalog) {
    if (cat.isHistorical) continue;
    const catName = normalize(cat.name);
    const catShort = normalize(cat.shortCode);
    if ((catName && norm.includes(catName)) || (catShort && norm === catShort)) {
      return {
        typeCode: cat.code,
        status: cat.baseStatus,
        reason: cat.name,
        comment: cleaned,
        documentRef: '',
        incomplete: false,
        needsReview: false,
      };
    }
  }

  const fb = findCode('PE', AttendanceStatus.PERMIT, ['OTHER', 'PERMIT']);
  return {
    ...fb,
    reason: 'Novedad no estándar',
    comment: cleaned,
    documentRef: '',
    incomplete: false,
    needsReview: true,
    reviewNote: `Texto no reconocido con certeza ("${cleaned.slice(0, 40)}")`,
  };
};

/** Extrae fechas de encabezados o rangos ("02-11-2026", "del 02/11/2026 al 06/11/2026"). */
const extractDateHeader = (line: string): string[] | null => {
  const trimmed = line.trim();
  const rangeMatch = /^(?:del\s+|desde\s+)?(\d{1,2})\s*[\/\-–]\s*(\d{1,2})\s*[\/\-–]\s*(\d{2,4})\s+(?:al|hasta)\s+(\d{1,2})\s*[\/\-–]\s*(\d{1,2})\s*[\/\-–]\s*(\d{2,4})\b/i.exec(trimmed);
  if (rangeMatch) {
    const d1 = toDateKeySafe(SHORT_TO_YEAR(rangeMatch[3]), Number(rangeMatch[2]), Number(rangeMatch[1]));
    const d2 = toDateKeySafe(SHORT_TO_YEAR(rangeMatch[6]), Number(rangeMatch[5]), Number(rangeMatch[4]));
    if (d1 && d2) {
      const expanded = expandSmallRange(d1, d2);
      if (expanded.length > 0) return expanded;
    }
  }

  const singleMatch = /^(\d{1,2})\s*[\/\-–]\s*(\d{1,2})\s*[\/\-–]\s*(\d{2,4})\b/.exec(trimmed);
  if (singleMatch && trimmed.replace(singleMatch[0], '').trim().length <= 4) {
    const dk = toDateKeySafe(SHORT_TO_YEAR(singleMatch[3]), Number(singleMatch[2]), Number(singleMatch[1]));
    return dk ? [dk] : [];
  }
  return null;
};

/** Detecta si una línea pegada trae dos o más bloques de trabajador+RUT en la misma línea y los separa. */
const splitConcatenatedWorkerSegments = (line: string): string[] => {
  const rutMatches = [...line.matchAll(/\brut\s*[:;.]?\s*[0-9]{1,2}[.,]?[0-9]{3}[.,\-]?[0-9]{3}[-.]?[0-9kK]\b/gi)];
  if (rutMatches.length <= 1) return [line];

  // Buscar el nombre antes del segundo RUT (último corte de palabra capitalizada/sección)
  const segments: string[] = [];
  let startIdx = 0;
  for (let i = 1; i < rutMatches.length; i++) {
    const rutStart = rutMatches[i].index ?? 0;
    const beforeSecondRut = line.slice(startIdx, rutStart);
    const nameMatch = /\s+([A-ZÁÉÍÓÚÑ][a-záéíóúñ?]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ?]+){0,2})\s*$/.exec(beforeSecondRut);
    if (nameMatch && nameMatch.index !== undefined && nameMatch.index > 0) {
      const splitPoint = startIdx + nameMatch.index;
      segments.push(line.slice(startIdx, splitPoint).trim());
      startIdx = splitPoint;
    }
  }
  segments.push(line.slice(startIdx).trim());
  return segments.filter(Boolean);
};

const detectHeaderSection = (lines: string[], knownSections: string[]): string | undefined => {
  for (const line of lines.slice(0, 8)) {
    const norm = normalize(line);
    if (!norm) continue;
    for (const s of knownSections) {
      const sn = normalize(s);
      if (sn && norm.includes(sn)) return s;
    }
    const secMatch = /\b(?:asistencia|seccion|area|dpto)\s+([a-z]{4,25})\b/.exec(norm);
    if (secMatch && !['mes', 'abril', 'noviembre', 'octubre', 'enero', 'marzo', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'diciembre'].includes(secMatch[1])) {
      return secMatch[1].charAt(0).toUpperCase() + secMatch[1].slice(1);
    }
  }
  return undefined;
};

export interface ParseOutlookOptions {
  defaultSection?: string;
  knownSections?: string[];
  planning?: Partial<PlanningBootstrapPayload>;
}

const resolveKnownSectionName = (
  candidate: string | undefined,
  knownSections?: string[]
): string | undefined => {
  const c = candidate?.trim();
  if (!c) return undefined;
  if (!knownSections || knownSections.length === 0) return c;
  const nc = normalize(c);
  const exact = knownSections.find(s => normalize(s) === nc);
  if (exact) return exact;
  return knownSections.find(s => nc.includes(normalize(s)) || normalize(s).includes(nc)) ?? c;
};

/**
 * Detecta si texto pegado (desde Excel/Outlook) es una matriz tabular separada por tabuladores
 * (por ejemplo "ASISTENCIA SECCION EXTRUSION NOVIEMBRE 2026") y la convierte a hoja estructurada.
 */
export const parsePastedTsvMatrixToSheets = (
  rawText: string,
  knownSections?: string[]
): LoadedSheetMatrix[] | null => {
  const rawLines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const tabbedLines = rawLines.filter(l => l.split('\t').length >= 5);
  if (tabbedLines.length < 2) return null;

  const matrix = rawLines
    .map(l => l.split('\t').map(cell => cell.trim()))
    .filter(row => row.some(cell => cell !== ''));
  if (matrix.length < 3) return null;

  try {
    const prepared = prepareSheet(matrix, '');
    const mapping = guessMapping(prepared.headers, prepared.rows);
    const dateCols = dateColumnsOf(prepared.headers, prepared.periodHint);
    const hasWideDays = dateCols.length >= 2 && mapping.name !== NO_COLUMN;
    const hasRowAttendance =
      mapping.name !== NO_COLUMN &&
      mapping.date !== NO_COLUMN &&
      (mapping.status !== NO_COLUMN || (mapping.comment !== undefined && mapping.comment !== NO_COLUMN));

    if (!hasWideDays && !hasRowAttendance) return null;
    const sheetTitle = resolveKnownSectionName(prepared.sectionHint, knownSections) || 'Pegado Outlook';
    return [{ name: sheetTitle, matrix }];
  } catch {
    return null;
  }
};

export const parseOutlookTextWithAI = (
  rawText: string,
  workers: Worker[],
  existingAttendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  options: ParseOutlookOptions = {}
): OutlookParseResult => {
  // Prioridad rápida: si el usuario pegó directamente una matriz tabular de Excel/Outlook (\t)
  const tsvSheets = parsePastedTsvMatrixToSheets(rawText, options.knownSections);
  if (tsvSheets) {
    const plan = prepareTabularHybridForSubq('Pegado Outlook', tsvSheets, '');
    const resolvedSection = resolveKnownSectionName(
      plan.detectedSection ?? options.defaultSection,
      options.knownSections
    );
    const ambiguousRecords: SubqExtractedRecord[] = plan.ambiguousEvents.map(ev => {
      const cls = classifyNoveltyText(ev.rawCode, catalog);
      return {
        workerName: ev.workerName,
        rut: ev.rut,
        section: ev.section,
        date: ev.dateStart,
        dateStart: ev.dateStart,
        dateEnd: ev.dateEnd,
        typeCode: cls.typeCode,
        typeName: cls.reason,
        status: cls.status,
        reason: cls.reason,
        observations: cls.comment,
        documentRef: cls.documentRef || '',
        scheduleCode: ev.scheduleCode,
        shiftCode: ev.shiftCode,
        confidence: cls.needsReview ? 0.65 : 0.92,
        missingInfo: cls.needsReview && cls.reviewNote ? [cls.reviewNote] : [],
      };
    });
    const tsvResult = buildSmartRowsFromHybridSubq({
      events: plan.deterministicEvents,
      codeMap: {},
      ambiguousRecords,
      workers,
      attendance: existingAttendance,
      catalog,
      defaultSection: resolvedSection,
      knownSections: options.knownSections,
      planning: options.planning,
    });
    if (tsvResult.rows.length > 0) {
      return {
        ...tsvResult,
        detectedSection: resolvedSection ?? tsvResult.detectedSection,
      };
    }
  }

  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const matcher = buildWorkerMatcher(workers);
  const detectedSection = detectHeaderSection(lines, options.knownSections ?? []) ?? options.defaultSection;

  let currentDates: string[] = [];
  let rowSeq = 0;
  const extracted: SmartImportRow[] = [];

  lines.forEach((rawLine, lineIdx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    // 1. Verificar encabezado de fecha o rango
    const headerDates = extractDateHeader(trimmed);
    if (headerDates !== null) {
      currentDates = headerDates;
      return;
    }

    // 2. Saltar saludos / títulos sin RUT ni datos de trabajador
    const normLine = normalize(trimmed);
    if (/^(?:boris|hola|estimad|buenos?\s+d[ií]as?|buenas?\s+tardes?|asistencia\b|saludos|atte)\b/i.test(normLine) && !/\brut\b/i.test(normLine)) {
      return;
    }

    // 3. Separar líneas pegadas con múltiples trabajadores/RUT
    const segments = splitConcatenatedWorkerSegments(trimmed);

    for (const seg of segments) {
      let workingSeg = seg;
      let rowDates = [...currentDates];

      // Override de fecha en la misma línea: "El día 22 – 10-2026 ..." o "del 02-11-2026 al 04-11-2026"
      const inlineRange = /\b(?:del|desde)\s+(\d{1,2})\s*[\/\-–]\s*(\d{1,2})\s*[\/\-–]\s*(\d{2,4})\s+(?:al|hasta)\s+(\d{1,2})\s*[\/\-–]\s*(\d{1,2})\s*[\/\-–]\s*(\d{2,4})\b/i.exec(workingSeg);
      if (inlineRange) {
        const d1 = toDateKeySafe(SHORT_TO_YEAR(inlineRange[3]), Number(inlineRange[2]), Number(inlineRange[1]));
        const d2 = toDateKeySafe(SHORT_TO_YEAR(inlineRange[6]), Number(inlineRange[5]), Number(inlineRange[4]));
        if (d1 && d2) {
          const exp = expandSmallRange(d1, d2);
          if (exp.length > 0) rowDates = exp;
        }
        workingSeg = workingSeg.replace(inlineRange[0], ' ');
      } else {
        const inlineDate = /\b(?:el\s+d[ií]a\s+)(\d{1,2})\s*[\/\-–]\s*(\d{1,2})\s*[\/\-–]\s*(\d{2,4})\b/i.exec(workingSeg);
        if (inlineDate) {
          const dk = toDateKeySafe(SHORT_TO_YEAR(inlineDate[3]), Number(inlineDate[2]), Number(inlineDate[1]));
          if (dk) rowDates = [dk];
          workingSeg = workingSeg.replace(inlineDate[0], ' ');
        }
      }

      // Remover basura de fecha rota al final como "0-07-2026"
      const corruptTrailingDate = /\b0-\d{2}-\d{4}\b/.exec(workingSeg);
      if (corruptTrailingDate) {
        workingSeg = workingSeg.replace(corruptTrailingDate[0], ' ');
      }

      // Extraer Nombre + RUT + Novedad
      let rawName = '';
      let rawRut = '';
      let tail = '';

      const labeledRut = /^(.*?)\b(?:rut)\b\s*[:;.]?\s*([0-9]{1,2}(?:[.,][0-9]{2,4}){1,2}(?:[-.][0-9kK])?(?:-[0-9kK])?|[0-9]{6,9}[-.]?[0-9kK])\b(.*)$/i.exec(workingSeg);
      const emptyRutLabel = /^(.*?)\b(?:rut)\b\s*[:;.]?\s*(.*)$/i.exec(workingSeg);
      const bareRut = /^(.*?)(\b[0-9]{1,2}(?:\.[0-9]{3}){2}-?[0-9kK]\b|\b[0-9]{7,8}-[0-9kK]\b)(.*)$/.exec(workingSeg);

      if (labeledRut) {
        rawName = labeledRut[1].trim();
        rawRut = labeledRut[2].trim();
        tail = labeledRut[3].trim();
      } else if (bareRut) {
        rawName = bareRut[1].trim();
        rawRut = bareRut[2].trim();
        tail = bareRut[3].trim();
      } else if (emptyRutLabel) {
        rawName = emptyRutLabel[1].trim();
        rawRut = '';
        tail = emptyRutLabel[2].trim();
      } else {
        // Último intento: "Nombre Apellido   Ausente / Licencia..."
        const loose = /^([A-ZÁÉÍÓÚÑ][^\t,;0-9]{3,35}?)(?:\s{2,}|\t|[-–—:])(.+)$/.exec(workingSeg);
        if (!loose) continue;
        rawName = loose[1].trim();
        tail = loose[2].trim();
      }

      rawName = rawName.replace(/^(?:sr\.?|sra\.?)\s*[:.]?\s*/i, '').replace(/[:;,.\s]+$/, '').trim();
      // Separar palabras pegadas como "BRUNOGARRIDO" cuando se muestran al usuario
      const displayRawName = /^[A-ZÁÉÍÓÚÑ]{8,}$/.test(rawName) ? rawName : rawName;
      const rutInfo = inspectRutCandidate(rawRut);
      const match = matchWorkerSmart(displayRawName, rutInfo, matcher);
      const novelty = classifyNoveltyText(tail, catalog);

      const targetDates = rowDates.length > 0 ? rowDates : [''];
      for (const dk of targetDates) {
        rowSeq++;
        const issues: string[] = [];
        const suggestions: SmartImportRow['suggestions'] = {};

        const worker = match.worker;
        const resolvedRut = worker?.rut ?? (rutInfo.valid ? rutInfo.formatted : rawRut);
        const resolvedName = worker?.name ?? displayRawName;
        const resolvedSection = worker?.section ?? detectedSection ?? 'Sin Sección';

        if (corruptTrailingDate) {
          issues.push(`Fragmento de fecha descartado al final ("${corruptTrailingDate[0]}")`);
        }

        if (!dk) {
          issues.push('No se encontró fecha asociada en el texto');
        }
        if (!rawRut && worker) {
          issues.push('RUT omitido en texto; asociado por nombre existente');
          suggestions.rut = worker.rut;
        } else if (!rawRut) {
          issues.push('RUT vacío o faltante');
        } else if (!rutInfo.valid && worker) {
          issues.push(`RUT con error en texto ("${rawRut}") vs RUT en BD ("${worker.rut}")`);
          suggestions.workerId = worker.id;
          suggestions.workerName = worker.name;
          suggestions.rut = worker.rut;
        } else if (!rutInfo.valid) {
          issues.push(`RUT inválido ("${rawRut}")`);
        } else if (rutInfo.repaired) {
          issues.push(`RUT normalizado desde "${rawRut}" → "${rutInfo.formatted}"`);
          suggestions.rut = rutInfo.formatted;
        }

        if (match.rutMismatch && worker && rutInfo.valid) {
          issues.push(`El RUT del correo (${rutInfo.formatted}) difiere del registrado para ${worker.name} (${worker.rut})`);
          suggestions.workerId = worker.id;
          suggestions.workerName = worker.name;
          suggestions.rut = worker.rut;
        }

        if (!worker) {
          issues.push('Trabajador no encontrado en la base de datos');
        } else {
          suggestions.workerId = worker.id;
          suggestions.workerName = worker.name;
          suggestions.section = worker.section;
        }

        if (novelty.incomplete) {
          issues.push(novelty.reviewNote ?? 'Información de novedad incompleta');
        } else if (novelty.needsReview && novelty.reviewNote) {
          issues.push(novelty.reviewNote);
        }

        const existingRec = worker && dk ? existingAttendance[worker.id]?.[dk] : undefined;
        let existingConflict: SmartImportRow['existingConflict'];
        if (existingRec) {
          const sameStatus = existingRec.status === novelty.status && (existingRec.typeCode ?? existingRec.status) === novelty.typeCode;
          existingConflict = {
            status: existingRec.status,
            typeCode: existingRec.typeCode,
            comment: existingRec.comment,
          };
          if (sameStatus) {
            issues.push('Registro idéntico ya existe en la base de datos');
          } else {
            issues.push(`Ya existe en BD otro estado (${existingRec.typeCode ?? existingRec.status}) para esta fecha`);
          }
        }

        // Clasificación inicial (duplicados internos y período dominante se calculan después en segunda pasada)
        let classification: ImportClassification = 'VALID';
        if (!dk || novelty.incomplete || (!worker && !rutInfo.valid)) {
          classification = 'INCOMPLETE';
        } else if (!worker && rutInfo.valid) {
          classification = 'NEW';
        } else if (existingRec) {
          const sameStatus = existingRec.status === novelty.status && (existingRec.typeCode ?? existingRec.status) === novelty.typeCode;
          classification = sameStatus ? 'DUPLICATE' : 'CONFLICT';
        } else if (match.rutMismatch || (!rutInfo.valid && Boolean(worker))) {
          classification = 'CONFLICT';
        } else if (novelty.needsReview || rutInfo.repaired || match.matchedBy === 'fuzzy' || Boolean(corruptTrailingDate)) {
          classification = 'REQUIRES_REVIEW';
        }

        const proposedAction =
          classification === 'VALID'
            ? 'Importar registro'
            : classification === 'NEW'
              ? 'Crear trabajador e importar (con confirmación)'
              : classification === 'DUPLICATE'
                ? 'Omitir duplicado o conservar uno'
                : classification === 'CONFLICT'
                  ? 'Resolver conflicto (BD vs correo)'
                  : classification === 'INCOMPLETE'
                    ? 'Completar datos antes de importar'
                    : 'Revisar sugerencia IA y confirmar';

        extracted.push({
          id: `ai-${rowSeq}`,
          lineNumber: lineIdx + 1,
          rawLine: workingSeg.trim(),
          accepted: classification === 'VALID',
          createNewWorker: false,
          modified: false,
          workerId: worker?.id,
          workerName: resolvedName,
          rawWorkerName: displayRawName,
          rut: resolvedRut,
          rawRut,
          section: resolvedSection,
          department: worker?.department ?? '',
          dateKey: dk,
          rawDate: dk || 'Sin fecha',
          typeCode: novelty.typeCode,
          originalCode: novelty.originalCode,
          status: novelty.status,
          scheduleCode: worker?.scheduleCode,
          shiftCode: worker?.rotatingShiftCode ?? null,
          rawNovelty: tail,
          reason: novelty.reason,
          comment: novelty.comment,
          documentRef: novelty.documentRef,
          classification,
          proposedAction,
          issues,
          suggestions,
          existingConflict,
        });
      }
    }
  });

  // Segunda pasada: detectar período dominante (ej. abril 2026 vs anomalía 07/06/2026) y duplicados dentro del mismo texto
  const monthCounts = new Map<string, number>();
  for (const row of extracted) {
    if (!row.dateKey) continue;
    const ym = row.dateKey.slice(0, 7);
    monthCounts.set(ym, (monthCounts.get(ym) ?? 0) + 1);
  }
  let dominantYm: string | undefined;
  let dominantCount = 0;
  for (const [ym, count] of monthCounts.entries()) {
    if (count > dominantCount) {
      dominantCount = count;
      dominantYm = ym;
    }
  }
  const dominantPeriod = dominantYm
    ? { year: Number(dominantYm.slice(0, 4)), month: Number(dominantYm.slice(5, 7)) }
    : undefined;

  const seenBatchKeys = new Set<string>();
  for (const row of extracted) {
    if (dominantYm && dominantCount >= 5 && row.dateKey && row.dateKey.slice(0, 7) !== dominantYm) {
      // Si un correo tiene 20 fechas en un mes y 1 fecha suelta en otro mes (ej. 07/06/26 en Abril), advertir
      const suggestedDate = `${dominantYm}-${row.dateKey.slice(8, 10)}`;
      if (isValidDateKey(suggestedDate)) row.suggestions.dateKey = suggestedDate;
      row.issues.push(`Fecha fuera del período predominante (${dominantYm})`);
      if (row.classification === 'VALID') {
        row.classification = 'REQUIRES_REVIEW';
        row.accepted = false;
        row.proposedAction = 'Verificar fecha (posible error de mes)';
      }
    }

    const identity = row.workerId ?? cleanRut(row.rut);
    if (identity && row.dateKey) {
      const batchKey = `${identity}|${row.dateKey}`;
      if (seenBatchKeys.has(batchKey)) {
        row.issues.push('Duplicado en el mismo texto/archivo (misma persona y fecha)');
        if (row.classification === 'VALID' || row.classification === 'REQUIRES_REVIEW') {
          row.classification = 'DUPLICATE';
          row.accepted = false;
          row.proposedAction = 'Elegir qué registro conservar';
        }
      } else {
        seenBatchKeys.add(batchKey);
      }
    }
  }

  const revalidated = revalidateSmartRows(extracted, workers, existingAttendance, catalog, options.planning);
  return {
    ...revalidated,
    detectedSection,
    dominantPeriod,
  };
};

/** Recalcula estado y clasificación cuando el usuario edita filas manualmente y valida contra programación laboral. */
export const revalidateSmartRows = (
  rows: SmartImportRow[],
  workers: Worker[],
  existingAttendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  planning?: Partial<PlanningBootstrapPayload>
): OutlookParseResult => {
  const matcher = buildWorkerMatcher(workers);
  const byId = new Map(workers.map(w => [w.id, w]));
  const seenKeys = new Set<string>();

  const next = rows.map(row => {
    const issues: string[] = [];
    const rutInfo = inspectRutCandidate(row.rut);
    const selectedWorker = (row.workerId ? byId.get(row.workerId) : undefined)
      ?? matchWorkerSmart(row.workerName, rutInfo, matcher).worker;
    const normCode = normalizeOfficialCode(row.typeCode);
    const canonicalCode = normCode?.officialCode ?? row.typeCode;
    const catItem = catalog.find(c => c.code === canonicalCode) ?? catalog.find(c => c.code === row.typeCode) ?? catalog.find(c => c.baseStatus === row.status);
    const status = catItem?.baseStatus ?? row.status;
    const validDate = isValidDateKey(row.dateKey);

    const rawNoveltyCheck = !row.modified ? classifyNoveltyText(row.rawNovelty, catalog) : null;
    const isUnmodifiedIncomplete = !row.modified && (row.classification === 'INCOMPLETE' || Boolean(rawNoveltyCheck?.incomplete));
    // Celdas tabulares de planilla (ej. PP/AC/PE) solo contienen código abreviado; exigir motivo prose solo en pegado texto/manual.
    const isMissingReason = !row.id.startsWith('xlsx-') && Boolean(catItem?.requiresReason && !row.reason.trim() && !row.comment.trim());

    if (!validDate) issues.push('Fecha inválida (usa YYYY-MM-DD)');
    if (!selectedWorker && !rutInfo.valid) issues.push('RUT inválido o trabajador no seleccionado');
    else if (!selectedWorker && !row.createNewWorker) issues.push('Trabajador no existe en BD (habilita crear nuevo o selecciona existente)');

    if (row.shiftCode && isForbiddenShiftValue(row.shiftCode)) {
      issues.push('Turno TOD prohibido; asigna Turno A, B, C o D.');
    }

    if (isUnmodifiedIncomplete && rawNoveltyCheck?.reviewNote) {
      issues.push(rawNoveltyCheck.reviewNote);
    } else if (isMissingReason && catItem) {
      issues.push(`La novedad "${catItem.name}" requiere motivo u observación`);
    }

    // Contraste contra programación laboral (días libres, jornadas por sección y feriados de Chile)
    let hasScheduleConflict = false;
    if (selectedWorker && validDate && planning) {
      const daySched = resolveWorkerDaySchedule(selectedWorker, row.dateKey, planning);
      const schedValidation = validateCodeWithSchedule(canonicalCode, daySched);
      for (const w of schedValidation.warnings) {
        if (!issues.includes(w)) issues.push(w);
      }
      if (schedValidation.requiresExceptionAuth && !row.modified) {
        hasScheduleConflict = true;
      }
    }

    if (!row.modified && row.issues.length > 0) {
      for (const prevIssue of row.issues) {
        if (!issues.includes(prevIssue)) issues.push(prevIssue);
      }
    }

    const existingRec = selectedWorker && validDate ? existingAttendance[selectedWorker.id]?.[row.dateKey] : undefined;
    let isConflict = hasScheduleConflict;
    let isDup = false;

    if (existingRec) {
      const same = existingRec.status === status && (existingRec.typeCode ?? existingRec.status) === canonicalCode;
      if (same) {
        isDup = true;
        if (!issues.includes('Registro idéntico ya existe en la base de datos')) {
          issues.push('Registro idéntico ya existe en la base de datos');
        }
      } else {
        isConflict = true;
        issues.push(`Conflicto con BD (${existingRec.typeCode ?? existingRec.status})`);
      }
    }

    const identity = selectedWorker?.id ?? cleanRut(row.rut);
    if (identity && validDate) {
      const k = `${identity}|${row.dateKey}`;
      if (seenKeys.has(k) && row.accepted) {
        isDup = true;
        issues.push('Duplicado seleccionado para la misma persona y fecha');
      } else if (row.accepted) {
        seenKeys.add(k);
      }
    }

    let classification: ImportClassification = 'VALID';
    if (!validDate || isUnmodifiedIncomplete || isMissingReason || (!selectedWorker && (!rutInfo.valid || row.workerName.trim().length < 4))) {
      classification = 'INCOMPLETE';
    } else if (isConflict) {
      classification = 'CONFLICT';
    } else if (isDup || (!row.modified && row.classification === 'DUPLICATE')) {
      classification = 'DUPLICATE';
    } else if (!row.modified && row.classification === 'CONFLICT') {
      classification = 'CONFLICT';
    } else if (!row.modified && row.classification === 'REQUIRES_REVIEW') {
      classification = 'REQUIRES_REVIEW';
    } else if (!selectedWorker && rutInfo.valid) {
      classification = 'NEW';
    } else if (issues.length > 0) {
      classification = 'REQUIRES_REVIEW';
    }

    return {
      ...row,
      typeCode: canonicalCode,
      originalCode: row.originalCode ?? (normCode?.normalizedFromVariant ? normCode.originalCode : undefined),
      workerId: selectedWorker?.id,
      workerName: selectedWorker?.name ?? row.workerName,
      rut: selectedWorker?.rut ?? (rutInfo.valid ? rutInfo.formatted : row.rut),
      status,
      classification,
      issues,
      existingConflict: existingRec
        ? { status: existingRec.status, typeCode: existingRec.typeCode, comment: existingRec.comment }
        : undefined,
      proposedAction:
        classification === 'VALID'
          ? 'Listo para importar'
          : classification === 'NEW'
            ? (row.createNewWorker ? 'Crear trabajador e importar' : 'Aprobar creación de trabajador')
            : classification === 'CONFLICT'
              ? 'Sobrescribir o rechazar'
              : classification === 'DUPLICATE'
                ? 'Conservar un registro'
                : 'Revisar / completar',
    };
  });

  return summarizeOutlookResult(next);
};

const summarizeOutlookResult = (
  rows: SmartImportRow[],
  detectedSection?: string,
  dominantPeriod?: { year: number; month: number }
): OutlookParseResult => {
  const summary: Record<ImportClassification, number> = {
    VALID: 0,
    NEW: 0,
    DUPLICATE: 0,
    CONFLICT: 0,
    INCOMPLETE: 0,
    REQUIRES_REVIEW: 0,
  };
  const periodCounts = new Map<string, number>();
  const sectionCounts = new Map<string, number>();
  for (const r of rows) {
    summary[r.classification]++;
    if (r.dateKey && r.dateKey.length >= 7) {
      const ym = r.dateKey.slice(0, 7);
      periodCounts.set(ym, (periodCounts.get(ym) ?? 0) + 1);
    }
    if (r.section?.trim()) {
      const sec = r.section.trim();
      sectionCounts.set(sec, (sectionCounts.get(sec) ?? 0) + 1);
    }
  }
  let resolvedPeriod = dominantPeriod;
  if (!resolvedPeriod && periodCounts.size > 0) {
    const [topYm] = [...periodCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const [yy, mm] = topYm.split('-').map(Number);
    if (Number.isFinite(yy) && Number.isFinite(mm)) {
      resolvedPeriod = { year: yy, month: mm };
    }
  }
  let resolvedSection = detectedSection;
  if (!resolvedSection && sectionCounts.size === 1) {
    resolvedSection = [...sectionCounts.keys()][0];
  }
  return { rows, detectedSection: resolvedSection, dominantPeriod: resolvedPeriod, summary };
};

const VALID_STATUS_SET = new Set<string>(['PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT', 'LIB', 'PC']);

/** Convierte un evento normalizado o registro SubQ en fila editable validada con emparejamiento inteligente de RUT/nombre. */
const pushNormalizedEventRows = (params: {
  draftRows: SmartImportRow[];
  lineCounterStart: number;
  rawLine: string;
  workerName: string;
  rut: string;
  section: string;
  dateStart: string;
  dateEnd: string;
  rawDate: string;
  rawTypeCode: string;
  originalCodeOverride?: string;
  rawTypeName?: string;
  rawStatus?: string;
  reason: string;
  observations: string;
  documentRef?: string;
  scheduleCodeRaw?: string;
  shiftCodeRaw?: string;
  missingInfo?: string[];
  matcher: WorkerMatcher;
  catalog: AttendanceCatalogItem[];
  defaultSection?: string;
  knownSections?: string[];
  idPrefix: string;
}): number => {
  const {
    draftRows,
    matcher,
    catalog,
    defaultSection,
    idPrefix,
  } = params;
  let lineCounter = params.lineCounterStart;

  const startKey = isValidDateKey(params.dateStart) ? params.dateStart : '';
  const endKey = isValidDateKey(params.dateEnd) ? params.dateEnd : startKey;
  const expandedDates =
    startKey && endKey && startKey <= endKey
      ? expandSmallRange(startKey, endKey, 60)
      : [startKey];

  const rutChecked = inspectRutCandidate(params.rut);
  const matched = matchWorkerSmart(params.workerName, rutChecked, matcher);
  const matchedWorker = matched.worker;

  const normFromCode = normalizeOfficialCode(params.rawTypeCode);
  const cleanUpper = params.rawTypeCode.trim().toUpperCase();
  const matchedCat =
    (normFromCode ? catalog.find(c => c.code.toUpperCase() === normFromCode.officialCode) : undefined) ??
    catalog.find(c => c.code.toUpperCase() === cleanUpper) ??
    (params.rawTypeName ? catalog.find(c => normalize(c.name) === normalize(params.rawTypeName!)) : undefined) ??
    catalog.find(c => c.shortCode.toUpperCase() === (normFromCode?.officialCode ?? cleanUpper));

  const resolvedStatus: AttendanceStatus =
    matchedCat?.baseStatus ??
    normFromCode?.entry.baseStatus ??
    (params.rawStatus && VALID_STATUS_SET.has(params.rawStatus.toUpperCase())
      ? (params.rawStatus.toUpperCase() as AttendanceStatus)
      : AttendanceStatus.ABSENT);

  const resolvedTypeCode = matchedCat?.code ?? normFromCode?.officialCode ?? fallbackOfficialCode(resolvedStatus);
  const originalRaw = (params.originalCodeOverride ?? params.rawTypeCode).trim();
  const originalVariant =
    originalRaw && originalRaw.toUpperCase() !== resolvedTypeCode.toUpperCase()
      ? originalRaw
      : (normFromCode?.normalizedFromVariant ? normFromCode.originalCode : undefined);

  const formattedRut = matchedWorker?.rut ?? (rutChecked.valid ? rutChecked.formatted : params.rut);
  const rawSectionResolved = resolveKnownSectionName(params.section.trim(), params.knownSections);
  const resolvedSection = rawSectionResolved || matchedWorker?.section || resolveKnownSectionName(defaultSection, params.knownSections) || defaultSection || '';

  const rawSched = String(params.scheduleCodeRaw ?? '').trim().toUpperCase();
  const scheduleCode: WorkScheduleCode | undefined =
    rawSched === 'NOCHE' || rawSched === 'TARDE' || rawSched === 'MANANA'
      ? rawSched
      : matchedWorker?.scheduleCode;
  const rawRot = String(params.shiftCodeRaw ?? '').trim().toUpperCase();
  const shiftCode: RotatingShiftCode | null | undefined =
    (ROTATING_SHIFT_CODES as readonly string[]).includes(rawRot)
      ? (rawRot as RotatingShiftCode)
      : (isForbiddenShiftValue(rawRot) ? null : matchedWorker?.rotatingShiftCode);

  for (const dateKey of expandedDates) {
    const issues = [...(params.missingInfo ?? [])];
    if (!dateKey) issues.push('Fecha ausente o inválida');
    if (!matchedWorker) {
      if (params.rut && !rutChecked.valid) {
        issues.push('RUT inválido o trabajador no registrado');
      } else if (!params.rut || params.workerName.trim().length < 4) {
        issues.push('Trabajador no encontrado o RUT faltante');
      }
    } else if (matched.rutMismatch) {
      issues.push(`RUT de origen (${params.rut}) difiere del registrado (${matchedWorker.rut}); empatado por nombre`);
    }
    if (rutChecked.repaired && !matchedWorker) {
      issues.push(`RUT normalizado automáticamente desde "${params.rut}"`);
    }
    if (rawRot && isForbiddenShiftValue(rawRot)) {
      issues.push('Turno TOD prohibido detectado en origen; asigna A, B, C o D.');
    }

    draftRows.push({
      id: `${idPrefix}-${lineCounter}-${dateKey || 'nodate'}`,
      lineNumber: lineCounter,
      rawLine: params.rawLine,
      accepted: Boolean(matchedWorker) && Boolean(dateKey) && !matched.rutMismatch,
      createNewWorker: false,
      modified: false,
      workerId: matchedWorker?.id,
      workerName: matchedWorker?.name ?? params.workerName,
      rawWorkerName: params.workerName,
      rut: formattedRut,
      rawRut: params.rut,
      section: resolvedSection,
      department: matchedWorker?.department,
      dateKey,
      rawDate: params.rawDate,
      typeCode: resolvedTypeCode,
      originalCode: originalVariant,
      status: resolvedStatus,
      scheduleCode,
      shiftCode,
      rawNovelty: params.rawTypeName || originalRaw || resolvedStatus,
      reason: params.reason,
      comment: params.observations,
      documentRef: params.documentRef ?? '',
      classification: issues.length > 0 ? 'REQUIRES_REVIEW' : 'VALID',
      proposedAction: 'Revisar',
      issues,
      suggestions: {
        workerId: matchedWorker?.id,
        workerName: matchedWorker?.name,
        rut: matchedWorker?.rut ?? (rutChecked.valid ? rutChecked.formatted : undefined),
        dateKey: dateKey || undefined,
        typeCode: resolvedTypeCode,
        section: matchedWorker?.section ?? (resolvedSection || undefined),
      },
    });
    lineCounter++;
  }

  return lineCounter;
};

/** Convierte la respuesta JSON de SubQ Savant 1.4 a filas editables validadas contra la BD y programación laboral. */
export const buildSmartRowsFromSubq = (
  subqRecords: SubqExtractedRecord[],
  workers: Worker[],
  attendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  defaultSection?: string,
  planning?: Partial<PlanningBootstrapPayload>
): OutlookParseResult => {
  const draftRows: SmartImportRow[] = [];
  const matcher = buildWorkerMatcher(workers);

  let lineCounter = 1;
  for (const item of subqRecords) {
    lineCounter = pushNormalizedEventRows({
      draftRows,
      lineCounterStart: lineCounter,
      rawLine: `${item.workerName} | ${item.rut} | ${item.dateStart || item.date} | ${item.typeName || item.typeCode || item.status}`,
      workerName: item.workerName,
      rut: item.rut,
      section: item.section,
      dateStart: isValidDateKey(item.dateStart) ? item.dateStart : item.date,
      dateEnd: isValidDateKey(item.dateEnd) ? item.dateEnd : (isValidDateKey(item.dateStart) ? item.dateStart : item.date),
      rawDate: item.date || item.dateStart || '',
      rawTypeCode: item.typeCode,
      rawTypeName: item.typeName,
      rawStatus: item.status,
      reason: item.reason,
      observations: item.observations,
      documentRef: item.documentRef,
      scheduleCodeRaw: item.scheduleCode,
      shiftCodeRaw: item.shiftCode,
      missingInfo: item.missingInfo,
      matcher,
      catalog,
      defaultSection,
      idPrefix: 'subq',
    });
  }

  return revalidateSmartRows(draftRows, workers, attendance, catalog, planning);
};

export interface SubqSheetChunk {
  text: string;
  label: string;
  referenceYear?: number;
  estimatedEvents: number;
}

export interface SubqSheetSerialization {
  hasAttendanceData: boolean;
  isPureWorkerRoster: boolean;
  chunks: SubqSheetChunk[];
}

const SKIP_WIDE_TOKENS = new Set(['', '-', '—', '*', '/', 'n/a']);

const dateKeyToEpochDay = (dateKey: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
};

const WEEKDAY_TOKENS = new Set(['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dias']);

const extractLegendLines = (matrix: unknown[][], headerRowIndex: number, dataRows: unknown[][], dateColsSet: Set<number>): string[] => {
  const notes = new Set<string>();
  const cleanTitleRows = matrix
    .filter(row => Array.isArray(row) && row.some(v => String(v ?? '').trim() !== ''))
    .slice(0, headerRowIndex);

  cleanTitleRows.forEach(row => {
    (row ?? []).forEach((cellVal, idx) => {
      if (dateColsSet.has(idx)) return;
      const s = String(cellVal ?? '').trim();
      if (!s || /^\d+([.,]\d+)?%?$/.test(s) || /^col(?:umna)?\s*\d+$/i.test(s)) return;
      const n = normalize(s);
      if (WEEKDAY_TOKENS.has(n) || n === 'filtro' || n === 'rut' || n === 'codigo' || n === 'nombres' || n.includes('trabajador')) {
        return;
      }
      if (s.length <= 120) notes.add(s);
    });
  });
  // Detectar leyendas explícitas al costado derecho de filas de datos (ej. "P=Presente", "L/M=Licencia Medica")
  dataRows.forEach(row => {
    (row ?? []).forEach(cellVal => {
      const s = String(cellVal ?? '').trim();
      if (s && s.length <= 90 && !/^\d+([.,]\d+)?%?$/.test(s) && /[=]|\([A-Z]{1,3}\)/.test(s)) {
        notes.add(s);
      }
    });
  });
  return [...notes].slice(0, 28);
};

export interface TabularDeterministicEvent {
  refKey?: string;
  sheetName: string;
  workerName: string;
  rut: string;
  section: string;
  dateStart: string;
  dateEnd: string;
  rawCode: string;
  reason?: string;
  observations?: string;
  scheduleCode?: string;
  shiftCode?: string;
}

export interface TabularHybridPlan {
  hasAttendanceData: boolean;
  isPureWorkerRoster: boolean;
  useHybridCsvMode: boolean;
  hybridPromptText?: string;
  deterministicEvents: TabularDeterministicEvent[];
  ambiguousEvents: TabularDeterministicEvent[];
  fallbackChunks: SubqSheetChunk[];
  detectedSection?: string;
  referenceYear?: number;
  summaryText: string;
}

const escapeCsvField = (v: unknown): string => {
  const s = String(v ?? '').replace(/\r?\n/g, ' ').trim();
  if (!s) return '';
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const isShortCellCode = (val: string): boolean => {
  const t = val.trim();
  if (!t || t.length > 10) return false;
  if (normalizeOfficialCode(t)) return true;
  return /^[A-Za-zÁÉÍÓÚÑ0-9/_-]{1,8}$/.test(t) && !t.includes(' ');
};

/**
 * Pipeline híbrido CSV + SubQ Savant 1.4 para planillas (.xlsx, .xls, .csv):
 * extrae en <50ms toda la matriz en CSV compacto y envía a SubQ Savant 1.4 UNA sola consulta
 * con leyendas, diccionario de códigos únicos y celdas narrativas ambiguas para máxima velocidad.
 */
export const prepareTabularHybridForSubq = (
  fileName: string,
  sheets: LoadedSheetMatrix[],
  extraText = ''
): TabularHybridPlan => {
  const fallbackSer = serializeExtractedSheetsForSubq(fileName, sheets, extraText);
  const deterministicEvents: TabularDeterministicEvent[] = [];
  const ambiguousEvents: TabularDeterministicEvent[] = [];
  const sheetMetaCsv: string[] = ['hoja,seccion,periodo,leyenda'];
  const uniqueCodeStats = new Map<string, { count: number; sheets: Set<string> }>();
  // No enviar nombres ni RUT en el bloque CSV ambiguo a IA externa: usar refKey opaco mapeado localmente.
  const ambiguousCsvLines: string[] = ['hoja,seccion,ref_id,fecha_inicio,fecha_fin,valor'];
  const detectedSections = new Set<string>();
  let firstPeriodYear: number | undefined;
  let totalSummaryLines: string[] = [];

  for (const sheet of sheets) {
    let prepared;
    try {
      prepared = prepareSheet(sheet.matrix, sheet.name);
    } catch {
      continue;
    }
    const { headers, rows, headerRowIndex, periodHint, sectionHint } = prepared;
    if (!firstPeriodYear && periodHint?.year) firstPeriodYear = periodHint.year;
    if (sectionHint) detectedSections.add(sectionHint);

    const mapping = guessMapping(headers, rows);
    const dateCols = dateColumnsOf(headers, periodHint);
    const mode = suggestMode(mapping, headers, periodHint);
    const isWide =
      dateCols.length >= 2 &&
      mapping.date === NO_COLUMN &&
      (mapping.status === NO_COLUMN || isAggregateSummaryHeader(headers[mapping.status] ?? ''));

    const nonProfileNonSummaryCols = headers.filter((h, idx) => {
      if (isAggregateSummaryHeader(h) || /^columna \d+$/i.test(h)) return false;
      return (
        idx !== mapping.name &&
        idx !== mapping.rut &&
        idx !== mapping.section &&
        idx !== mapping.jobTitle &&
        idx !== mapping.shift &&
        idx !== mapping.hireDate
      );
    });
    if (mode === 'workers' && !isWide && dateCols.length === 0 && nonProfileNonSummaryCols.length === 0) {
      continue;
    }

    const dateColSet = new Set(dateCols);
    const legendLines = extractLegendLines(sheet.matrix, headerRowIndex, rows, dateColSet);
    const periodLabel = periodHint ? `${periodHint.year}-${String(periodHint.month).padStart(2, '0')}` : '';
    sheetMetaCsv.push(
      [sheet.name, sectionHint ?? '', periodLabel, legendLines.join(' | ')].map(escapeCsvField).join(',')
    );

    const registerUniqueCode = (code: string) => {
      const key = code.trim().toUpperCase();
      if (!key) return;
      const prev = uniqueCodeStats.get(key) ?? { count: 0, sheets: new Set<string>() };
      prev.count++;
      prev.sheets.add(sheet.name);
      uniqueCodeStats.set(key, prev);
    };

    if (isWide) {
      const colDateKeys = dateCols.map(
        col => parseExcelDate(headers[col]) ?? parseDayNumberHeader(headers[col], periodHint) ?? headers[col]
      );
      for (const row of rows) {
        const rawName = mapping.name !== NO_COLUMN ? String(row?.[mapping.name] ?? '').trim() : '';
        const rawRut = mapping.rut !== NO_COLUMN ? String(row?.[mapping.rut] ?? '').trim() : '';
        const rawSec = mapping.section !== NO_COLUMN ? String(row?.[mapping.section] ?? '').trim() : (sectionHint ?? '');
        const rawShift = mapping.shift !== undefined && mapping.shift !== NO_COLUMN ? String(row?.[mapping.shift] ?? '').trim() : '';
        if (!rawName && !rawRut) continue;
        if (normalize(rawRut) === 'rut' || normalize(rawRut) === 'codigo') continue;
        if (!rawRut && (/^(total|subtotal|promedio|resumen|criterios?|leyenda|filtro)\b/i.test(normalize(rawName)) || /^\d+$/.test(rawName))) {
          continue;
        }
        if (rawSec) detectedSections.add(rawSec);

        const segments: Array<{ start: string; end: string; code: string; epoch: number | null }> = [];
        for (let idx = 0; idx < dateCols.length; idx++) {
          const col = dateCols[idx];
          const val = String(row?.[col] ?? '').trim();
          const normVal = normalize(val);
          if (SKIP_WIDE_TOKENS.has(normVal) || /^\d+([.,]\d+)?%?$/.test(val)) continue;
          const dateKey = colDateKeys[idx];
          const epoch = dateKeyToEpochDay(dateKey);
          const prev = segments[segments.length - 1];
          if (
            prev &&
            normalize(prev.code) === normVal &&
            prev.epoch !== null &&
            epoch !== null &&
            epoch - prev.epoch === 1
          ) {
            prev.end = dateKey;
            prev.epoch = epoch;
          } else {
            segments.push({ start: dateKey, end: dateKey, code: val, epoch });
          }
        }
        for (const seg of segments) {
          if (isShortCellCode(seg.code)) {
            registerUniqueCode(seg.code);
            deterministicEvents.push({
              sheetName: sheet.name,
              workerName: rawName,
              rut: rawRut,
              section: rawSec,
              dateStart: seg.start,
              dateEnd: seg.end,
              rawCode: seg.code,
              shiftCode: rawShift || undefined,
            });
          } else {
            const refKey = `AMB_${ambiguousEvents.length + 1}`;
            ambiguousEvents.push({
              refKey,
              sheetName: sheet.name,
              workerName: rawName,
              rut: rawRut,
              section: rawSec,
              dateStart: seg.start,
              dateEnd: seg.end,
              rawCode: seg.code,
              shiftCode: rawShift || undefined,
            });
            ambiguousCsvLines.push(
              [sheet.name, rawSec, refKey, seg.start, seg.end, seg.code].map(escapeCsvField).join(',')
            );
          }
        }
      }
    } else if (mapping.date !== NO_COLUMN && (mapping.status !== NO_COLUMN || mapping.comment !== NO_COLUMN)) {
      for (const row of rows) {
        const rawName = mapping.name !== NO_COLUMN ? String(row?.[mapping.name] ?? '').trim() : '';
        const rawRut = mapping.rut !== NO_COLUMN ? String(row?.[mapping.rut] ?? '').trim() : '';
        const rawSec = mapping.section !== NO_COLUMN ? String(row?.[mapping.section] ?? '').trim() : (sectionHint ?? '');
        const rawDateVal = mapping.date !== NO_COLUMN ? String(row?.[mapping.date] ?? '').trim() : '';
        const parsedDate = parseExcelDate(row?.[mapping.date] ?? rawDateVal) ?? '';
        const rawStatusVal = mapping.status !== NO_COLUMN ? String(row?.[mapping.status] ?? '').trim() : '';
        const rawComment = mapping.comment !== undefined && mapping.comment !== NO_COLUMN ? String(row?.[mapping.comment] ?? '').trim() : '';
        if (!rawName && !rawRut) continue;
        if (parsedDate && isShortCellCode(rawStatusVal)) {
          registerUniqueCode(rawStatusVal);
          deterministicEvents.push({
            sheetName: sheet.name,
            workerName: rawName,
            rut: rawRut,
            section: rawSec,
            dateStart: parsedDate,
            dateEnd: parsedDate,
            rawCode: rawStatusVal,
            observations: rawComment || undefined,
          });
        } else {
          const refKey = `AMB_${ambiguousEvents.length + 1}`;
          ambiguousEvents.push({
            refKey,
            sheetName: sheet.name,
            workerName: rawName,
            rut: rawRut,
            section: rawSec,
            dateStart: parsedDate || rawDateVal,
            dateEnd: parsedDate || rawDateVal,
            rawCode: `${rawStatusVal} ${rawComment}`.trim(),
            observations: rawComment || undefined,
          });
          ambiguousCsvLines.push(
            [sheet.name, rawSec, refKey, parsedDate || rawDateVal, parsedDate || rawDateVal, `${rawStatusVal} ${rawComment}`.trim()]
              .map(escapeCsvField)
              .join(',')
          );
        }
      }
    }
  }

  // Usar diccionario + CSV compacto cuando existen eventos estructurados y las filas ambiguas son acotadas (<= 35)
  const useHybridCsvMode = deterministicEvents.length > 0 && ambiguousCsvLines.length <= 36;
  let hybridPromptText: string | undefined;

  if (useHybridCsvMode) {
    const codeLines = ['codigo_celda,ocurrencias,hojas'];
    for (const [code, meta] of uniqueCodeStats.entries()) {
      codeLines.push([code, meta.count, [...meta.sheets].join(' | ')].map(escapeCsvField).join(','));
    }
    const parts = [
      `[MODO_NORMALIZACION_TABULAR_CSV]`,
      `Archivo: ${fileName} | Eventos detectados: ${deterministicEvents.length}`,
      `HOJAS_Y_LEYENDAS (CSV):\n${sheetMetaCsv.join('\n')}`,
      `CODIGOS_CELDA_CSV:\n${codeLines.join('\n')}`,
    ];
    if (ambiguousCsvLines.length > 1) {
      parts.push(`FILAS_TEXTO_AMBIGUO_CSV:\n${ambiguousCsvLines.join('\n')}`);
    }
    hybridPromptText = parts.join('\n\n');
    totalSummaryLines = [`${fileName}: ${deterministicEvents.length} rangos CSV, ${uniqueCodeStats.size} códigos únicos, ${ambiguousCsvLines.length - 1} filas ambiguas`];
  }

  return {
    hasAttendanceData: fallbackSer.hasAttendanceData,
    isPureWorkerRoster: fallbackSer.isPureWorkerRoster,
    useHybridCsvMode,
    hybridPromptText,
    deterministicEvents,
    fallbackChunks: fallbackSer.chunks,
    ambiguousEvents,
    detectedSection: detectedSections.size === 1 ? [...detectedSections][0] : undefined,
    referenceYear: firstPeriodYear,
    summaryText: totalSummaryLines[0] ?? `${fileName} (${fallbackSer.chunks.length} bloques)`,
  };
};

/** Combina el diccionario normalizado + filas ambiguas devueltos por SubQ con la matriz CSV extraída de Excel. */
export const buildSmartRowsFromHybridSubq = (params: {
  events: TabularDeterministicEvent[];
  codeMap: Record<string, string>;
  ambiguousRecords: SubqExtractedRecord[];
  ambiguousEvents?: TabularDeterministicEvent[];
  workers: Worker[];
  attendance: AttendanceData;
  catalog: AttendanceCatalogItem[];
  defaultSection?: string;
  knownSections?: string[];
  planning?: Partial<PlanningBootstrapPayload>;
}): OutlookParseResult => {
  const {
    events,
    codeMap,
    ambiguousRecords,
    ambiguousEvents = [],
    workers,
    attendance,
    catalog,
    defaultSection,
    knownSections,
    planning,
  } = params;
  const normalizedCodeMap = new Map<string, string>();
  for (const [k, v] of Object.entries(codeMap)) {
    normalizedCodeMap.set(k.trim().toUpperCase(), String(v).trim().toUpperCase());
  }

  const matcher = buildWorkerMatcher(workers);
  const draftRows: SmartImportRow[] = [];
  let lineCounter = 1;

  for (const ev of events) {
    const rawKey = ev.rawCode.trim().toUpperCase();
    const mappedBySubq = normalizedCodeMap.get(rawKey);
    const effectiveCode = mappedBySubq && normalizeOfficialCode(mappedBySubq) ? mappedBySubq : ev.rawCode;
    lineCounter = pushNormalizedEventRows({
      draftRows,
      lineCounterStart: lineCounter,
      rawLine: `${ev.sheetName} | ${ev.workerName} | ${ev.rut} | ${ev.dateStart}${ev.dateEnd !== ev.dateStart ? `..${ev.dateEnd}` : ''} | ${ev.rawCode}`,
      workerName: ev.workerName,
      rut: ev.rut,
      section: ev.section,
      dateStart: ev.dateStart,
      dateEnd: ev.dateEnd,
      rawDate: ev.dateStart,
      rawTypeCode: effectiveCode,
      originalCodeOverride: ev.rawCode,
      rawTypeName: mappedBySubq ?? ev.rawCode,
      reason: ev.reason ?? '',
      observations: ev.observations ?? '',
      scheduleCodeRaw: ev.scheduleCode,
      shiftCodeRaw: ev.shiftCode,
      matcher,
      catalog,
      defaultSection,
      knownSections,
      idPrefix: 'xlsx-ai',
    });
  }

  const ambiguousByRef = new Map<string, TabularDeterministicEvent>();
  for (const ev of ambiguousEvents) {
    if (ev.refKey) ambiguousByRef.set(ev.refKey.toUpperCase(), ev);
  }
  const matchedAmbRefs = new Set<string>();

  for (const item of ambiguousRecords) {
    const candidateRef = [item.workerName, item.rut]
      .map(v => String(v ?? '').trim().toUpperCase())
      .find(v => ambiguousByRef.has(v));
    const localEv = candidateRef ? ambiguousByRef.get(candidateRef) : undefined;
    if (candidateRef) matchedAmbRefs.add(candidateRef);

    lineCounter = pushNormalizedEventRows({
      draftRows,
      lineCounterStart: lineCounter,
      rawLine: `${localEv?.workerName ?? item.workerName} | ${localEv?.rut ?? item.rut} | ${item.dateStart || item.date} | ${item.typeName || item.typeCode || item.status}`,
      workerName: localEv?.workerName || item.workerName,
      rut: localEv?.rut || item.rut,
      section: localEv?.section || item.section,
      dateStart: isValidDateKey(item.dateStart) ? item.dateStart : (isValidDateKey(item.date) ? item.date : (localEv?.dateStart ?? '')),
      dateEnd: isValidDateKey(item.dateEnd) ? item.dateEnd : (isValidDateKey(item.dateStart) ? item.dateStart : (isValidDateKey(item.date) ? item.date : (localEv?.dateEnd ?? ''))),
      rawDate: item.date || item.dateStart || localEv?.dateStart || '',
      rawTypeCode: item.typeCode,
      rawTypeName: item.typeName,
      rawStatus: item.status,
      reason: item.reason || localEv?.reason || '',
      observations: item.observations || localEv?.observations || '',
      documentRef: item.documentRef,
      scheduleCodeRaw: item.scheduleCode || localEv?.scheduleCode,
      shiftCodeRaw: item.shiftCode || localEv?.shiftCode,
      missingInfo: item.missingInfo,
      matcher,
      catalog,
      defaultSection,
      knownSections,
      idPrefix: 'xlsx-amb',
    });
  }

  // Garantizar que eventos ambiguos no devueltos por IA no se pierdan silenciosamente.
  for (const ev of ambiguousEvents) {
    if (ev.refKey && matchedAmbRefs.has(ev.refKey.toUpperCase())) continue;
    lineCounter = pushNormalizedEventRows({
      draftRows,
      lineCounterStart: lineCounter,
      rawLine: `${ev.sheetName} | ${ev.workerName} | ${ev.rut} | ${ev.dateStart}..${ev.dateEnd} | ${ev.rawCode}`,
      workerName: ev.workerName,
      rut: ev.rut,
      section: ev.section,
      dateStart: ev.dateStart,
      dateEnd: ev.dateEnd,
      rawDate: ev.dateStart,
      rawTypeCode: ev.rawCode,
      originalCodeOverride: ev.rawCode,
      rawTypeName: ev.rawCode,
      reason: ev.reason ?? '',
      observations: ev.observations ?? '',
      scheduleCodeRaw: ev.scheduleCode,
      shiftCodeRaw: ev.shiftCode,
      matcher,
      catalog,
      defaultSection,
      knownSections,
      idPrefix: 'xlsx-amb-fb',
    });
  }

  return revalidateSmartRows(draftRows, workers, attendance, catalog, planning);
};

/**
 * Serializa hojas tabulares (XLSX/XLS/CSV/HTML) a bloques CSV compactos por rangos consecutivos
 * para analizar con SubQ Savant 1.4 cuando la hoja no tiene estructura de códigos estándar.
 */
export const serializeExtractedSheetsForSubq = (
  fileName: string,
  sheets: LoadedSheetMatrix[],
  extraText = ''
): SubqSheetSerialization => {
  const MAX_EVENTS_PER_CHUNK = 50;
  const MAX_CHARS_PER_CHUNK = 12000;
  const chunks: SubqSheetChunk[] = [];
  let hasAttendanceData = false;
  let sawAnySheet = false;
  let firstPeriodYear: number | undefined;

  for (const sheet of sheets) {
    let prepared;
    try {
      prepared = prepareSheet(sheet.matrix, sheet.name);
    } catch {
      continue;
    }
    sawAnySheet = true;
    const { headers, rows, headerRowIndex, periodHint, sectionHint } = prepared;
    if (!firstPeriodYear && periodHint?.year) firstPeriodYear = periodHint.year;

    const mapping = guessMapping(headers, rows);
    const dateCols = dateColumnsOf(headers, periodHint);
    const mode = suggestMode(mapping, headers, periodHint);
    const isWide =
      dateCols.length >= 2 &&
      mapping.date === NO_COLUMN &&
      (mapping.status === NO_COLUMN || isAggregateSummaryHeader(headers[mapping.status] ?? ''));

    // Si solo contiene columnas de ficha de personal sin columnas ni fechas de asistencia, es nómina pura.
    const nonProfileNonSummaryCols = headers.filter((h, idx) => {
      if (isAggregateSummaryHeader(h) || /^columna \d+$/i.test(h)) return false;
      return (
        idx !== mapping.name &&
        idx !== mapping.rut &&
        idx !== mapping.section &&
        idx !== mapping.jobTitle &&
        idx !== mapping.shift &&
        idx !== mapping.hireDate
      );
    });
    if (mode === 'workers' && !isWide && dateCols.length === 0 && nonProfileNonSummaryCols.length === 0) {
      continue;
    }

    hasAttendanceData = true;
    const dateColSet = new Set(dateCols);
    const legendLines = extractLegendLines(sheet.matrix, headerRowIndex, rows, dateColSet);
    const compactHeaderBlock = [
      `Archivo:${fileName} | Hoja:${sheet.name}${sectionHint ? ` | Sec:${sectionHint}` : ''}${periodHint ? ` | Per:${periodHint.year}-${String(periodHint.month).padStart(2, '0')}` : ''}`,
      legendLines.length > 0 ? `Leyenda:${legendLines.slice(0, 14).join(' | ')}` : '',
      'sec,nombre,rut,ini,fin,cod',
    ].filter(Boolean).join('\n');

    const lineEntries: Array<{ text: string; events: number }> = [];

    if (isWide) {
      const colDateKeys = dateCols.map(
        col => parseExcelDate(headers[col]) ?? parseDayNumberHeader(headers[col], periodHint) ?? headers[col]
      );
      for (const row of rows) {
        const rawName = mapping.name !== NO_COLUMN ? String(row?.[mapping.name] ?? '').trim() : '';
        const rawRut = mapping.rut !== NO_COLUMN ? String(row?.[mapping.rut] ?? '').trim() : '';
        const rawSec = mapping.section !== NO_COLUMN ? String(row?.[mapping.section] ?? '').trim() : (sectionHint ?? '');
        if (!rawName && !rawRut) continue;
        if (normalize(rawRut) === 'rut' || normalize(rawRut) === 'codigo') continue;
        if (!rawRut && (/^(total|subtotal|promedio|resumen|criterios?|leyenda|filtro)\b/i.test(normalize(rawName)) || /^\d+$/.test(rawName))) {
          continue;
        }

        const segments: Array<{ start: string; end: string; code: string; epoch: number | null }> = [];
        for (let idx = 0; idx < dateCols.length; idx++) {
          const col = dateCols[idx];
          const val = String(row?.[col] ?? '').trim();
          const normVal = normalize(val);
          if (SKIP_WIDE_TOKENS.has(normVal) || /^\d+([.,]\d+)?%?$/.test(val)) continue;
          const dateKey = colDateKeys[idx];
          const epoch = dateKeyToEpochDay(dateKey);
          const prev = segments[segments.length - 1];
          if (
            prev &&
            normalize(prev.code) === normVal &&
            prev.epoch !== null &&
            epoch !== null &&
            epoch - prev.epoch === 1
          ) {
            prev.end = dateKey;
            prev.epoch = epoch;
          } else {
            segments.push({ start: dateKey, end: dateKey, code: val, epoch });
          }
        }
        for (const s of segments) {
          lineEntries.push({
            text: [rawSec, rawName || 'Sin nombre', rawRut || 'N/D', s.start, s.end, s.code].map(escapeCsvField).join(','),
            events: 1,
          });
        }
      }
    } else {
      for (const row of rows) {
        const pairs: string[] = [];
        headers.forEach((h, idx) => {
          if (isAggregateSummaryHeader(h)) return;
          const val = String(row?.[idx] ?? '').trim();
          if (val) pairs.push(`${h}:${val}`);
        });
        if (pairs.length >= 2) {
          lineEntries.push({ text: pairs.map(escapeCsvField).join(','), events: 1 });
        }
      }
    }

    let currentLines: string[] = [];
    let currentEvents = 0;
    let currentChars = compactHeaderBlock.length;

    const flushChunk = () => {
      if (currentLines.length === 0) return;
      const chunkNum = chunks.length + 1;
      chunks.push({
        text: `${compactHeaderBlock}\n${currentLines.join('\n')}`,
        label: `${fileName} · ${sheet.name}${chunkNum > 1 ? ` (parte ${chunkNum})` : ''}`,
        referenceYear: periodHint?.year,
        estimatedEvents: currentEvents,
      });
      currentLines = [];
      currentEvents = 0;
      currentChars = compactHeaderBlock.length;
    };

    for (const entry of lineEntries) {
      if (
        currentLines.length > 0 &&
        (currentEvents + entry.events > MAX_EVENTS_PER_CHUNK || currentChars + entry.text.length > MAX_CHARS_PER_CHUNK)
      ) {
        flushChunk();
      }
      currentLines.push(entry.text);
      currentEvents += entry.events;
      currentChars += entry.text.length + 1;
    }
    flushChunk();
  }

  // Si no hubo filas en hojas pero sí texto extraído (ej. correo/HTML), enviarlo como bloque textual.
  if (chunks.length === 0 && extraText.trim()) {
    hasAttendanceData = true;
    chunks.push({
      text: extraText.slice(0, 45_000),
      label: fileName,
      referenceYear: firstPeriodYear,
      estimatedEvents: 1,
    });
  }

  return {
    hasAttendanceData,
    isPureWorkerRoster: sawAnySheet && !hasAttendanceData && !extraText.trim(),
    chunks,
  };
};
