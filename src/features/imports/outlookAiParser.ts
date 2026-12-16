import type {
  AttendanceCatalogItem, AttendanceData, AttendanceStatus, SubqExtractedRecord, Worker,
} from '../../types/domain';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { isValidDateKey } from '../../utils/dateUtils';
import { normalize } from './importParser';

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
  status: AttendanceStatus;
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
): ClassifiedNovelty => {
  const cleaned = rawTail.trim().replace(/^[–—\-:;,.\s]+/, '').trim();
  const norm = normalize(cleaned);

  const findCode = (code: string, fallbackStatus: AttendanceStatus): { typeCode: string; status: AttendanceStatus } => {
    const entry = catalog.find(c => c.code === code && c.active) ?? catalog.find(c => c.code === code);
    return entry
      ? { typeCode: entry.code, status: entry.baseStatus }
      : { typeCode: fallbackStatus, status: fallbackStatus };
  };

  if (!cleaned) {
    const fb = findCode('OTHER', 'PERMIT' as AttendanceStatus);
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
    const fb = findCode('OTHER', 'PERMIT' as AttendanceStatus);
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

  // Renuncia / término
  if (norm.includes('renuncio') || norm.includes('renuncia') || norm.includes('finiquit')) {
    const fb = findCode('OTHER', 'PERMIT' as AttendanceStatus);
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

  // Vacaciones + posible mezcla ("Vacaciones// Permiso")
  if (/\bvac(?:aciones|acion|\.|,|$)/.test(norm) || norm.startsWith('vac')) {
    const fb = findCode('VACATION', 'VACATION' as AttendanceStatus);
    const mixed = norm.includes('permiso');
    return {
      ...fb,
      reason: 'Vacaciones',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: mixed,
      reviewNote: mixed ? 'Menciona Vacaciones y Permiso; confirma la novedad definitiva' : undefined,
    };
  }

  // Licencia médica / L/M / IST
  if (
    /\bl\s*\/\s*m(?:edica)?\b/.test(norm) ||
    /\blic(?:encia)?\b/.test(norm) ||
    /\benviado a ist\b/.test(norm) ||
    /\bmutual\b|\bachs\b/.test(norm)
  ) {
    const fb = findCode('LICENSE', 'LICENSE' as AttendanceStatus);
    return {
      ...fb,
      reason: isIst ? 'Licencia médica / Derivado IST' : 'Licencia médica',
      comment: cleaned,
      documentRef: docRef,
      incomplete: false,
      needsReview: false,
    };
  }

  // Retiro o salida con permiso / horario
  if (
    norm.includes('se retira') ||
    norm.includes('retira a') ||
    /\bsale\b.*\b(?:regresa|ingresa|hrs|horas|\d{1,2}[:.]\d{2})\b/.test(norm)
  ) {
    const isMedicalOrSpecial =
      isIst ||
      norm.includes('enferm') ||
      norm.includes('fallec') ||
      norm.includes('emergencia') ||
      norm.includes('curacion') ||
      norm.includes('sindical') ||
      norm.includes('tramite') ||
      norm.includes('t / personal') ||
      norm.includes('servipag');

    if (isIst || norm.includes('fallec')) {
      const fb = findCode('PERMIT', 'PERMIT' as AttendanceStatus);
      return {
        ...fb,
        reason: isIst ? 'Retiro médico / IST' : 'Permiso especial',
        comment: cleaned,
        documentRef: docRef,
        incomplete: false,
        needsReview: false,
      };
    }

    const fb = findCode('PRESENT', 'PRESENT' as AttendanceStatus);
    const timeMention = extractTimeMention(cleaned);
    return {
      ...fb,
      reason: isMedicalOrSpecial ? 'Retiro con permiso justificado' : 'Retiro con permiso',
      comment: timeMention ? cleaned : `Retiro informado: ${cleaned}`,
      documentRef: docRef,
      incomplete: false,
      needsReview: false,
    };
  }

  // Ingreso tardío / atraso
  if (
    norm.includes('ingresa a') ||
    /\b(?:a las|hrs|horas)\b.*\d{1,2}[:.]\d{2}/.test(norm) ||
    /^\s*(?:ingresa|llega|a las)\s+\d/.test(norm) ||
    norm.includes('atraso') ||
    norm === 'at' ||
    norm === 'a/t'
  ) {
    const fb = findCode('LATE', 'LATE' as AttendanceStatus);
    return {
      ...fb,
      reason: 'Atraso / Ingreso fuera de horario',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Permiso sin goce de sueldo
  if (norm.includes('sin goce')) {
    const fb = findCode('UNPAID_PERMIT', 'PERMIT' as AttendanceStatus);
    return {
      ...fb,
      reason: 'Permiso sin goce de sueldo',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Comisión de servicio / Capacitación / Suspensión
  if (norm.includes('comision')) {
    const fb = findCode('COMMISSION', 'PRESENT' as AttendanceStatus);
    return { ...fb, reason: 'Comisión de servicio', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }
  if (norm.includes('capacitacion') || norm.includes('curso') || norm.includes('charla')) {
    const fb = findCode('TRAINING', 'PRESENT' as AttendanceStatus);
    return { ...fb, reason: 'Capacitación', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }
  if (norm.includes('suspension') || norm.includes('suspendido')) {
    const fb = findCode('SUSPENSION', 'ABSENT' as AttendanceStatus);
    return { ...fb, reason: 'Suspensión', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }

  // Ausente con aviso / Ausente C/Permiso
  if (
    (norm.includes('ausente') || norm.startsWith('c /') || norm.startsWith('c/')) &&
    (norm.includes('c/aviso') || norm.includes('c / aviso') || norm.includes('con aviso') || norm.includes('c/a') || norm.includes('c/permiso') || norm.includes('c / permiso') || norm.includes('aviso') || norm.includes('enferm')) &&
    !norm.includes('sin aviso') &&
    !norm.includes('s/aviso') &&
    !norm.includes('s / aviso') &&
    !norm.includes('s/a')
  ) {
    if (norm.includes('c / permiso') || norm.includes('c/permiso')) {
      const fb = findCode('PERMIT', 'PERMIT' as AttendanceStatus);
      return { ...fb, reason: 'Con permiso', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
    }
    const fb = findCode('ABSENT_JUSTIFIED', 'ABSENT' as AttendanceStatus);
    return {
      ...fb,
      reason: norm.includes('enferm') ? 'Ausente con aviso (Enfermo)' : 'Ausente con aviso',
      comment: cleaned,
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Permiso administrativo explícito ("C / Permiso", "Permiso")
  if (/\bpermiso\b|^c\s*\/\s*permiso/.test(norm) || norm === 'pa' || norm === 'pe') {
    const fb = findCode('PERMIT', 'PERMIT' as AttendanceStatus);
    return { ...fb, reason: 'Permiso', comment: cleaned, documentRef: '', incomplete: false, needsReview: false };
  }

  // Ausente sin aviso / falta / S/Aviso / Ausente genérico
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
    const fb = findCode('ABSENT', 'ABSENT' as AttendanceStatus);
    return {
      ...fb,
      reason: norm.includes('sin aviso') || norm.includes('s/a') || norm.includes('s /') ? 'Ausente sin aviso' : 'Ausente',
      comment: norm.includes('aviso') ? cleaned : (norm === 'ausente' || norm === 'ausente.' ? '' : cleaned),
      documentRef: '',
      incomplete: false,
      needsReview: false,
    };
  }

  // Coincidencia contra tipos personalizados definidos en catálogo
  for (const cat of catalog) {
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

  const fb = findCode('OTHER', 'PERMIT' as AttendanceStatus);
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
}

export const parseOutlookTextWithAI = (
  rawText: string,
  workers: Worker[],
  existingAttendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  options: ParseOutlookOptions = {}
): OutlookParseResult => {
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
          status: novelty.status,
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

  return summarizeOutlookResult(extracted, detectedSection, dominantPeriod);
};

/** Recalcula estado y clasificación cuando el usuario edita filas manualmente en la tabla de previsualización. */
export const revalidateSmartRows = (
  rows: SmartImportRow[],
  workers: Worker[],
  existingAttendance: AttendanceData,
  catalog: AttendanceCatalogItem[]
): OutlookParseResult => {
  const matcher = buildWorkerMatcher(workers);
  const byId = new Map(workers.map(w => [w.id, w]));
  const seenKeys = new Set<string>();

  const next = rows.map(row => {
    const issues: string[] = [];
    const rutInfo = inspectRutCandidate(row.rut);
    const selectedWorker = (row.workerId ? byId.get(row.workerId) : undefined)
      ?? matchWorkerSmart(row.workerName, rutInfo, matcher).worker;
    const catItem = catalog.find(c => c.code === row.typeCode) ?? catalog.find(c => c.baseStatus === row.status);
    const status = catItem?.baseStatus ?? row.status;
    const validDate = isValidDateKey(row.dateKey);

    const rawNoveltyCheck = !row.modified ? classifyNoveltyText(row.rawNovelty, catalog) : null;
    const isUnmodifiedIncomplete = !row.modified && (row.classification === 'INCOMPLETE' || Boolean(rawNoveltyCheck?.incomplete));
    const isMissingReason = Boolean(catItem?.requiresReason && !row.reason.trim() && !row.comment.trim());

    if (!validDate) issues.push('Fecha inválida (usa YYYY-MM-DD)');
    if (!selectedWorker && !rutInfo.valid) issues.push('RUT inválido o trabajador no seleccionado');
    else if (!selectedWorker && !row.createNewWorker) issues.push('Trabajador no existe en BD (habilita crear nuevo o selecciona existente)');

    if (isUnmodifiedIncomplete && rawNoveltyCheck?.reviewNote) {
      issues.push(rawNoveltyCheck.reviewNote);
    } else if (isMissingReason && catItem) {
      issues.push(`La novedad "${catItem.name}" requiere motivo u observación`);
    }

    if (!row.modified && row.issues.length > 0) {
      for (const prevIssue of row.issues) {
        if (!issues.includes(prevIssue)) issues.push(prevIssue);
      }
    }

    const existingRec = selectedWorker && validDate ? existingAttendance[selectedWorker.id]?.[row.dateKey] : undefined;
    let isConflict = false;
    let isDup = false;

    if (existingRec) {
      const same = existingRec.status === status && (existingRec.typeCode ?? existingRec.status) === row.typeCode;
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
    } else if (isDup) {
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
  for (const r of rows) summary[r.classification]++;
  return { rows, detectedSection, dominantPeriod, summary };
};

const VALID_STATUS_SET = new Set<string>(['PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT']);

/** Convierte la respuesta JSON de SubQ Savant 1.4 a filas editables validadas contra la BD. */
export const buildSmartRowsFromSubq = (
  subqRecords: SubqExtractedRecord[],
  workers: Worker[],
  attendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  defaultSection?: string
): OutlookParseResult => {
  const draftRows: SmartImportRow[] = [];
  const workersByRut = new Map(workers.map(w => [cleanRut(w.rut), w]));
  const workersByName = new Map(workers.map(w => [normalize(w.name), w]));

  let lineCounter = 1;
  for (const item of subqRecords) {
    const startKey = isValidDateKey(item.dateStart) ? item.dateStart : (isValidDateKey(item.date) ? item.date : '');
    const endKey = isValidDateKey(item.dateEnd) ? item.dateEnd : startKey;
    const expandedDates =
      startKey && endKey && startKey <= endKey
        ? expandSmallRange(startKey, endKey, 60)
        : [isValidDateKey(item.date) ? item.date : ''];

    const rutClean = cleanRut(item.rut);
    const nameKey = normalize(item.workerName);
    const matchedWorker =
      (rutClean ? workersByRut.get(rutClean) : undefined) ??
      (nameKey ? workersByName.get(nameKey) : undefined);

    const matchedCat =
      catalog.find(c => c.code.toUpperCase() === item.typeCode.trim().toUpperCase()) ??
      catalog.find(c => normalize(c.name) === normalize(item.typeName)) ??
      catalog.find(c => c.shortCode.toUpperCase() === item.typeCode.trim().toUpperCase());

    const resolvedStatus: AttendanceStatus =
      matchedCat?.baseStatus ??
      (VALID_STATUS_SET.has(item.status.toUpperCase())
        ? (item.status.toUpperCase() as AttendanceStatus)
        : ('ABSENT' as AttendanceStatus));

    const resolvedTypeCode = matchedCat?.code ?? resolvedStatus;
    const rutInfo = getRutError(item.rut);
    const formattedRut = matchedWorker?.rut ?? (!rutInfo && item.rut ? formatRut(item.rut) : item.rut);
    const resolvedSection = item.section.trim() || matchedWorker?.section || defaultSection || '';

    for (const dateKey of expandedDates) {
      const issues = [...(item.missingInfo ?? [])];
      if (!dateKey) issues.push('Fecha ausente o inválida');
      if (!matchedWorker && rutInfo) issues.push('RUT inválido o trabajador no registrado');

      draftRows.push({
        id: `subq-${lineCounter}-${dateKey || 'nodate'}`,
        lineNumber: lineCounter,
        rawLine: `${item.workerName} | ${item.rut} | ${dateKey} | ${item.typeName || item.status}`,
        accepted: !matchedWorker ? false : Boolean(dateKey),
        createNewWorker: false,
        modified: false,
        workerId: matchedWorker?.id,
        workerName: matchedWorker?.name ?? item.workerName,
        rawWorkerName: item.workerName,
        rut: formattedRut,
        rawRut: item.rut,
        section: resolvedSection,
        department: matchedWorker?.department,
        dateKey,
        rawDate: item.date || item.dateStart || '',
        typeCode: resolvedTypeCode,
        status: resolvedStatus,
        rawNovelty: item.typeName || item.typeCode || item.status,
        reason: item.reason,
        comment: item.observations,
        documentRef: item.documentRef,
        classification: issues.length > 0 ? 'REQUIRES_REVIEW' : 'VALID',
        proposedAction: 'Revisar',
        issues,
        suggestions: {
          workerId: matchedWorker?.id,
          workerName: matchedWorker?.name,
          rut: matchedWorker?.rut,
          dateKey: dateKey || undefined,
          typeCode: resolvedTypeCode,
          section: matchedWorker?.section ?? (resolvedSection || undefined),
        },
      });
      lineCounter++;
    }
  }

  return revalidateSmartRows(draftRows, workers, attendance, catalog);
};
