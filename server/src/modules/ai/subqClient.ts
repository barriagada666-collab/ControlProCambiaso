import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  fallbackCodeFromStatus,
  OFFICIAL_ATTENDANCE_CATALOG,
  type AttendanceStatus,
  normalizeOfficialCode,
} from '../../domain/attendance.js';

export const SUBQ_DEFAULT_ENDPOINT = 'https://api.subq.ai/v1';
export const SUBQ_DEFAULT_MODEL = 'subq-savant-1.4';
export const SUBQ_SUPPORTED_MODELS = [
  'subq-savant-1.4',
  'subq-savant-latest',
  'subq-snap-1.3',
  'subq-snap-latest',
] as const;

export type SubqConnectionStatus =
  | 'UNCONFIGURED'
  | 'PENDING_TEST'
  | 'CONNECTED'
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'ERROR';

export interface SubqTestResult {
  ok: boolean;
  status: SubqConnectionStatus;
  httpStatus?: number;
  model: string;
  modelAvailable: boolean;
  availableModels: string[];
  latencyMs: number;
  message: string;
  sampleReply?: string;
  checkedAt: string;
}

export interface SubqExtractedRecord {
  workerName: string;
  rut: string;
  section: string;
  date: string;
  dateStart: string;
  dateEnd: string;
  scheduleCode: string;
  shiftCode: string;
  typeCode: string;
  typeName: string;
  status: string;
  reason: string;
  observations: string;
  documentRef: string;
  missingInfo: string[];
  confidence: number;
}

export interface SubqParseOutcome {
  model: string;
  latencyMs: number;
  promptChars: number;
  truncatedPrompt?: boolean;
  cached?: boolean;
  records: SubqExtractedRecord[];
  codeMap: Record<string, string>;
  rawJson: unknown;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  warnings: string[];
}

const subqExtractedSchema = z.object({
  workerName: z.string().catch(''),
  rut: z.string().catch(''),
  section: z.string().catch(''),
  date: z.string().catch(''),
  dateStart: z.string().catch(''),
  dateEnd: z.string().catch(''),
  scheduleCode: z.string().catch(''),
  shiftCode: z.string().catch(''),
  typeCode: z.string().catch(''),
  typeName: z.string().catch(''),
  status: z.string().catch('ABSENT'),
  reason: z.string().catch(''),
  observations: z.string().catch(''),
  documentRef: z.string().catch(''),
  missingInfo: z.array(z.string()).catch([]),
  confidence: z.coerce.number().min(0).max(1).catch(0.8),
});

const subqResponseEnvelopeSchema = z.object({
  records: z.array(subqExtractedSchema).optional(),
  rows: z.array(z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())])).optional(),
  r: z.array(z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())])).optional(),
  codeMap: z.record(z.string(), z.string()).optional(),
  m: z.record(z.string(), z.string()).optional(),
  warnings: z.array(z.string()).optional(),
  w: z.array(z.string()).optional(),
});

const OFFICIAL_BY_CODE = new Map(OFFICIAL_ATTENDANCE_CATALOG.map(c => [c.code.toUpperCase(), c]));
const VALID_BASE_STATUSES = new Set<string>(['PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT', 'LIB', 'PC']);

const resolveCatalogMeta = (
  rawTypeCode: string,
  rawTypeName: string,
  rawStatus: string,
  catalog: AnalyzeAttendanceTextInput['catalog']
): { typeCode: string; typeName: string; status: AttendanceStatus } => {
  const normalized = normalizeOfficialCode(rawTypeCode);
  const codeUpper = normalized?.officialCode ?? rawTypeCode.trim().toUpperCase();
  const fromCatalog =
    catalog.find(c => c.code.toUpperCase() === codeUpper) ??
    catalog.find(c => c.shortCode?.toUpperCase() === codeUpper) ??
    catalog.find(c => c.name.trim().toLowerCase() === rawTypeName.trim().toLowerCase());
  const officialEntry = OFFICIAL_BY_CODE.get(fromCatalog?.code.toUpperCase() ?? codeUpper);
  const statusCandidate = fromCatalog?.baseStatus ?? normalized?.entry.baseStatus ?? rawStatus.trim().toUpperCase();
  const safeStatus: AttendanceStatus = VALID_BASE_STATUSES.has(statusCandidate)
    ? (statusCandidate as AttendanceStatus)
    : 'ABSENT';
  const finalCode = fromCatalog?.code ?? normalized?.officialCode ?? officialEntry?.code ?? fallbackCodeFromStatus(safeStatus);
  const finalName = fromCatalog?.name ?? officialEntry?.name ?? (rawTypeName.trim() || finalCode);
  return { typeCode: finalCode, typeName: finalName, status: safeStatus };
};

const normalizeCompactRowToRecord = (
  raw: Array<unknown> | Record<string, unknown>,
  catalog: AnalyzeAttendanceTextInput['catalog']
): SubqExtractedRecord => {
  // Soporta tupla posicional compacta: [workerName, rut, section, dateStart, dateEnd, typeCode, reason, observations, scheduleCode, shiftCode, missingInfo]
  let workerName = '';
  let rut = '';
  let section = '';
  let dateStart = '';
  let dateEnd = '';
  let rawCode = '';
  let reason = '';
  let observations = '';
  let scheduleCode = '';
  let shiftCode = '';
  let missingInfo: string[] = [];

  if (Array.isArray(raw)) {
    const str = (i: number) => (raw[i] === null || raw[i] === undefined ? '' : String(raw[i]).trim());
    workerName = str(0);
    rut = str(1);
    section = str(2);
    dateStart = str(3);
    dateEnd = str(4) || dateStart;
    rawCode = str(5);
    reason = str(6);
    observations = str(7);
    scheduleCode = str(8).toUpperCase();
    shiftCode = str(9).toUpperCase();
    if (Array.isArray(raw[10])) missingInfo = raw[10].map(v => String(v).trim()).filter(Boolean);
  } else {
    const pick = (...keys: string[]): string => {
      for (const k of keys) {
        if (raw[k] !== undefined && raw[k] !== null) return String(raw[k]).trim();
      }
      return '';
    };
    workerName = pick('workerName', 'w', 'n');
    rut = pick('rut', 'u', 'r');
    section = pick('section', 's');
    dateStart = pick('dateStart', 'date', 'd', 'ini');
    dateEnd = pick('dateEnd', 'e', 'fin') || dateStart;
    rawCode = pick('typeCode', 'c', 'code', 'cod');
    reason = pick('reason', 'm', 'motivo');
    observations = pick('observations', 'o', 'obs');
    scheduleCode = pick('scheduleCode', 'j', 'jor').toUpperCase();
    shiftCode = pick('shiftCode', 't', 'tur').toUpperCase();
    if (Array.isArray(raw.missingInfo)) {
      missingInfo = raw.missingInfo.map(v => String(v).trim()).filter(Boolean);
    }
  }

  if (shiftCode === 'TOD') shiftCode = '';
  const meta = resolveCatalogMeta(rawCode, reason, '', catalog);
  if (!workerName && !rut && !missingInfo.includes('Trabajador')) missingInfo.push('Trabajador/RUT');
  if (!dateStart && !missingInfo.includes('Fecha')) missingInfo.push('Fecha');

  return {
    workerName,
    rut,
    section,
    date: dateStart,
    dateStart,
    dateEnd,
    scheduleCode,
    shiftCode,
    typeCode: meta.typeCode,
    typeName: meta.typeName,
    status: meta.status,
    reason,
    observations,
    documentRef: '',
    missingInfo,
    confidence: 0.92,
  };
};

const normalizeFullRecord = (
  rec: SubqExtractedRecord,
  catalog: AnalyzeAttendanceTextInput['catalog']
): SubqExtractedRecord => {
  const meta = resolveCatalogMeta(rec.typeCode || rec.typeName, rec.typeName, rec.status, catalog);
  const shiftCode = rec.shiftCode?.trim().toUpperCase() === 'TOD' ? '' : rec.shiftCode?.trim().toUpperCase();
  const dateStart = rec.dateStart || rec.date;
  const dateEnd = rec.dateEnd || dateStart;
  return {
    ...rec,
    date: rec.date || dateStart,
    dateStart,
    dateEnd,
    shiftCode,
    typeCode: meta.typeCode,
    typeName: meta.typeName,
    status: meta.status,
  };
};

const BLOCKED_HOSTS_REGEX =
  /^(localhost$|127\.|169\.254\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.|0x[0-9a-f]+$|^\d+$|\[?(::1|::|fe80:|fc00:|fd[0-9a-f]{2}:))/i;
const INTERNAL_HOSTNAMES_REGEX = /^(postgres|keycloak|minio|valkey|redis|metadata(?:\.google\.internal)?)$|\.(local|internal|localhost)$/i;

/** Valida que el endpoint IA use HTTPS público seguro (localhost permitido solo en NODE_ENV=test). */
export const validateSubqEndpointUrl = (rawUrl: string, allowLocalInTest: boolean): string => {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL de endpoint SubQ inválida.');
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:') {
    if (!(allowLocalInTest && parsed.protocol === 'http:' && isLoopback)) {
      throw new Error('El endpoint de SubQ debe usar protocolo HTTPS.');
    }
  }
  if (!allowLocalInTest && (isLoopback || BLOCKED_HOSTS_REGEX.test(hostname) || INTERNAL_HOSTNAMES_REGEX.test(hostname) || /^\d+$/.test(hostname))) {
    throw new Error('Host privado o interno no permitido para integración externa.');
  }
  return trimmed;
};

const sanitizeErrorText = (raw: string, apiKey?: string): string => {
  let clean = raw.replace(/\s+/g, ' ').trim();
  if (apiKey && apiKey.length >= 4) {
    clean = clean.split(apiKey).join('[REDACTADO]');
  }
  return clean.slice(0, 280);
};

const extractApiErrorMessage = async (response: Response, apiKey?: string): Promise<string> => {
  try {
    const text = await response.text();
    if (!text) return `HTTP ${response.status} ${response.statusText}`;
    try {
      const json = JSON.parse(text) as { error?: { message?: string }; message?: string; detail?: string };
      const msg = json.error?.message ?? json.message ?? json.detail ?? text;
      return sanitizeErrorText(String(msg), apiKey);
    } catch {
      return sanitizeErrorText(text, apiKey);
    }
  } catch {
    return `HTTP ${response.status} ${response.statusText}`;
  }
};

const mapFailureStatus = (httpStatus?: number, error?: unknown): SubqConnectionStatus => {
  if (httpStatus === 401 || httpStatus === 403) return 'AUTH_ERROR';
  if (httpStatus === 429) return 'RATE_LIMIT';
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return 'TIMEOUT';
  }
  return 'ERROR';
};

export interface SubqClientOptions {
  apiKey: string;
  endpointUrl?: string;
  model?: string;
  timeoutMs?: number;
  allowLocalInTest?: boolean;
}

/**
 * Ejecuta una prueba REAL contra la API de SubQ (`GET /models` y `POST /chat/completions`)
 * usando autenticación Bearer y el modelo `subq-savant-1.4`. Nunca simula respuestas exitosas.
 */
export const testSubqConnection = async (options: SubqClientOptions): Promise<SubqTestResult> => {
  const endpoint = validateSubqEndpointUrl(
    options.endpointUrl ?? SUBQ_DEFAULT_ENDPOINT,
    Boolean(options.allowLocalInTest)
  );
  const model = (options.model ?? SUBQ_DEFAULT_MODEL).trim() || SUBQ_DEFAULT_MODEL;
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 25_000, 100), 90_000);
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();

  let availableModels: string[] = [];
  let modelAvailable = false;

  try {
    const modelsRes = await fetch(`${endpoint}/models`, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!modelsRes.ok) {
      const latencyMs = Date.now() - startedAt;
      const errDetail = await extractApiErrorMessage(modelsRes, options.apiKey);
      const status = mapFailureStatus(modelsRes.status);
      return {
        ok: false,
        status,
        httpStatus: modelsRes.status,
        model,
        modelAvailable: false,
        availableModels: [],
        latencyMs,
        message:
          status === 'AUTH_ERROR'
            ? `Autenticación rechazada por SubQ (${modelsRes.status}): ${errDetail}`
            : status === 'RATE_LIMIT'
              ? `Límite de uso alcanzado en SubQ (429): ${errDetail}`
              : `SubQ respondió con error HTTP ${modelsRes.status}: ${errDetail}`,
        checkedAt,
      };
    }

    const modelsPayload = (await modelsRes.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
    };
    availableModels = (modelsPayload.data ?? [])
      .map(item => item.id)
      .filter((id): id is string => typeof id === 'string');
    modelAvailable =
      availableModels.length === 0 ||
      availableModels.some(id => id === model || id.startsWith('subq-savant'));

    // Verifica además capacidad real de inferencia sobre chat/completions con parámetros oficiales de Savant.
    // Nota oficial docs.subq.ai: temperature debe ser 1 (u omitirse), y se omite max_tokens para no agotar tokens de razonamiento.
    const remainingMs = Math.max(500, timeoutMs - (Date.now() - startedAt));
    const chatBody: Record<string, unknown> = {
      model,
      temperature: 1,
      messages: [
        {
          role: 'user',
          content: 'Confirma disponibilidad respondiendo exactamente: {"ok":true}',
        },
      ],
    };
    if (model.toLowerCase().includes('savant')) {
      chatBody.reasoning_effort = 'low';
    }
    const chatRes = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(chatBody),
      signal: AbortSignal.timeout(remainingMs),
    });

    const latencyMs = Date.now() - startedAt;
    if (!chatRes.ok) {
      const errDetail = await extractApiErrorMessage(chatRes, options.apiKey);
      const status = mapFailureStatus(chatRes.status);
      return {
        ok: false,
        status,
        httpStatus: chatRes.status,
        model,
        modelAvailable,
        availableModels,
        latencyMs,
        message:
          status === 'AUTH_ERROR'
            ? `Credenciales rechazadas en ${model} (${chatRes.status}): ${errDetail}`
            : status === 'RATE_LIMIT'
              ? `Límite de peticiones SubQ alcanzado (429): ${errDetail}`
              : `Fallo al invocar ${model} (${chatRes.status}): ${errDetail}`,
        checkedAt,
      };
    }

    const chatJson = (await chatRes.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const sampleReply = sanitizeErrorText(
      chatJson.choices?.[0]?.message?.content ?? '',
      options.apiKey
    );

    return {
      ok: true,
      status: 'CONNECTED',
      httpStatus: chatRes.status,
      model,
      modelAvailable: true,
      availableModels,
      latencyMs,
      message: `Conexión real verificada con ${model} (${latencyMs} ms).`,
      sampleReply,
      checkedAt,
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const status = mapFailureStatus(undefined, error);
    const detail = error instanceof Error ? sanitizeErrorText(error.message, options.apiKey) : 'Error de red';
    return {
      ok: false,
      status,
      model,
      modelAvailable,
      availableModels,
      latencyMs,
      message:
        status === 'TIMEOUT'
          ? `Tiempo de espera agotado al conectar con SubQ (${timeoutMs} ms).`
          : `No se pudo establecer conexión con SubQ: ${detail}`,
      checkedAt,
    };
  }
};

const stripMarkdownJsonFence = (raw: string): string => {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
};

export interface AnalyzeAttendanceTextInput extends SubqClientOptions {
  text: string;
  sections: string[];
  catalog: Array<{ code: string; name: string; shortCode?: string; baseStatus: string }>;
  workersHint?: Array<{ rut: string; name: string; section: string; scheduleCode?: string; rotatingShiftCode?: string | null }>;
  referenceYear?: number;
  signal?: AbortSignal;
  bypassCache?: boolean;
}

export class SubqApiError extends Error {
  constructor(
    public readonly connectionStatus: SubqConnectionStatus,
    public readonly httpStatus: number,
    message: string,
    public readonly upstreamStatus?: number
  ) {
    super(message);
    this.name = 'SubqApiError';
  }
}

const SUBQ_CACHE_TTL_MS = 5 * 60 * 1000;
const SUBQ_CACHE_MAX_ENTRIES = 60;
const subqParseCache = new Map<string, { expiresAt: number; outcome: SubqParseOutcome }>();

const buildSubqCacheKey = (parts: string[]): string =>
  createHash('sha256').update(parts.join('\u0001')).digest('hex');

const readSubqCache = (key: string): SubqParseOutcome | null => {
  const entry = subqParseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    subqParseCache.delete(key);
    return null;
  }
  return entry.outcome;
};

const writeSubqCache = (key: string, outcome: SubqParseOutcome): void => {
  if (subqParseCache.size >= SUBQ_CACHE_MAX_ENTRIES) {
    const oldestKey = subqParseCache.keys().next().value;
    if (oldestKey) subqParseCache.delete(oldestKey);
  }
  subqParseCache.set(key, { expiresAt: Date.now() + SUBQ_CACHE_TTL_MS, outcome });
};

const buildCombinedAbortSignal = (timeoutMs: number, external?: AbortSignal): { signal: AbortSignal; cleanup: () => void } => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => {
    ctrl.abort(new DOMException(`Timeout ${timeoutMs}ms`, 'TimeoutError'));
  }, timeoutMs);
  const onExternalAbort = () => ctrl.abort(external?.reason ?? new DOMException('Solicitud cancelada por el usuario', 'AbortError'));
  if (external) {
    if (external.aborted) onExternalAbort();
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    },
  };
};

/** Formato JSON garantizado compatible con SubQ Savant 1.4 sin latencia excesiva de compilación gramatical. */
const SUBQ_JSON_OBJECT_FORMAT = { type: 'json_object' } as const;

/** Envía contenido de Outlook/archivo a SubQ Savant 1.4 para extracción JSON estructurada. */
export const analyzeAttendanceTextWithSubq = async (
  input: AnalyzeAttendanceTextInput
): Promise<SubqParseOutcome> => {
  const endpoint = validateSubqEndpointUrl(
    input.endpointUrl ?? SUBQ_DEFAULT_ENDPOINT,
    Boolean(input.allowLocalInTest)
  );
  const model = (input.model ?? SUBQ_DEFAULT_MODEL).trim() || SUBQ_DEFAULT_MODEL;
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 120_000, 100), 180_000);
  const startedAt = Date.now();

  const isTabularDictMode = input.text.startsWith('[MODO_NORMALIZACION_TABULAR_CSV]');
  const catalogCodesList = input.catalog.map(c => `${c.code}=${c.name}`).join('; ');
  const catalogCodesOnly = input.catalog.map(c => c.code).join(',');

  const systemPrompt = isTabularDictMode
    ? [
        'Eres analista de control de asistencia en Chile usando ÚNICAMENTE el Catálogo Oficial Centralizado.',
        'Recibes en CSV compacto leyendas de planilla Excel, códigos únicos encontrados y (opcionalmente) celdas de texto libre ambiguo.',
        'Responde EXCLUSIVAMENTE JSON compacto: {"codeMap":{...},"rows":[[workerName,rut,section,dateStart,dateEnd,typeCode,reason,observations,scheduleCode,shiftCode]],"warnings":[...]}.',
        `REGLA codeMap: Mapea CADA código/símbolo recibido en CODIGOS_CELDA_CSV a uno exacto de [${catalogCodesOnly}] según las leyendas del libro (ej: L->LIC, L/C->LIC, L/M->LIC, VA->VAC, V->VAC, P/P->PP, S/A->AS, C/A->AC). A, C/P y C/T son categorías propias: NO conviertas A en AS/AC, C/P en PE ni C/T en P. Si no hay equivalencia inequívoca, no mapees el código y repórtalo en warnings.`,
        'REGLA rows: Emite filas SOLO para FILAS_TEXTO_AMBIGUO_CSV si existen; si no hay texto ambiguo, devuelve "rows":[]. Turnos válidos SOLO A,B,C,D (JAMÁS TOD).',
        `Año ref: ${input.referenceYear ?? new Date().getFullYear()}. Secciones: ${input.sections.join(', ')}.`,
        `Catálogo oficial: ${catalogCodesList}.`,
      ].join('\n')
    : [
        'Eres analista experto en control de asistencia laboral en Chile y utilizas ÚNICAMENTE el Catálogo Oficial Centralizado.',
        'Responde EXCLUSIVAMENTE JSON compacto con tuplas posicionales:',
        '{"rows":[[workerName,rut,section,dateStart,dateEnd,typeCode,reason,observations,scheduleCode,shiftCode]],"warnings":[]}',
        'Donde: dateStart/dateEnd en YYYY-MM-DD (si es 1 día repítelo o deja ""; si es rango consecutivo emite 1 fila), scheduleCode=(MANANA|TARDE|NOCHE|""), shiftCode=(A|B|C|D|"" JAMÁS TOD).',
        `typeCode SOLO puede ser uno de los códigos oficiales [${catalogCodesOnly}] con el significado del catálogo. Normaliza: L, L/C, L/M -> LIC; V, VA -> VAC; A/T -> AT; P/P -> PP; S/A -> AS; C/A -> AC. A, C/P y C/T son categorías propias: NO conviertas A en AS/AC, C/P en PE ni C/T en P. Si no hay equivalencia inequívoca, deja el código sin inventar y repórtalo en warnings.`,
        'NO inventes trabajador, RUT, fecha, jornada ni turno; déjalos "". Preserva en observations detalles de horas o aclaraciones del texto.',
        `Año ref: ${input.referenceYear ?? new Date().getFullYear()}. Secciones: ${input.sections.join(', ')}.`,
        `Catálogo: ${catalogCodesList}.`,
        input.workersHint?.length
          ? `Nómina (rut|nombre|sec|jor|tur): ${input.workersHint.slice(0, 180).map(w => `${w.rut}|${w.name}|${w.section}|${w.scheduleCode ?? ''}|${w.rotatingShiftCode ?? ''}`).join('; ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

  const truncatedPrompt = input.text.length > 48_000;
  const effectiveUserText = truncatedPrompt ? input.text.slice(0, 48_000) : input.text;
  const promptChars = systemPrompt.length + effectiveUserText.length;

  const cacheKey = buildSubqCacheKey([
    endpoint,
    model,
    input.apiKey,
    String(input.referenceYear ?? ''),
    systemPrompt,
    effectiveUserText,
  ]);
  if (!input.bypassCache) {
    const hit = readSubqCache(cacheKey);
    if (hit) {
      return {
        ...hit,
        latencyMs: 0,
        cached: true,
        usage: hit.usage ? { ...hit.usage, promptTokens: 0, completionTokens: 0, totalTokens: 0 } : undefined,
      };
    }
  }

  const parseBody: Record<string, unknown> = {
    model,
    temperature: 1,
    response_format: SUBQ_JSON_OBJECT_FORMAT,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: effectiveUserText },
    ],
  };
  if (model.toLowerCase().includes('savant')) {
    parseBody.reasoning_effort = 'low';
  }

  const { signal: reqSignal, cleanup: cleanupAbort } = buildCombinedAbortSignal(timeoutMs, input.signal);
  let response: Response;
  try {
    response = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(parseBody),
      signal: reqSignal,
    });
  } catch (error) {
    if (input.signal?.aborted) {
      throw new SubqApiError('ERROR', 499, 'Análisis cancelado por el usuario.');
    }
    const connStatus = mapFailureStatus(undefined, error);
    const detail = error instanceof Error ? sanitizeErrorText(error.message, input.apiKey) : 'Error de red';
    throw new SubqApiError(
      connStatus,
      connStatus === 'TIMEOUT' ? 504 : 502,
      connStatus === 'TIMEOUT'
        ? `Tiempo de espera agotado al procesar con SubQ (${timeoutMs} ms).`
        : `Error de red llamando a SubQ: ${detail}`
    );
  } finally {
    cleanupAbort();
  }

  const latencyMs = Date.now() - startedAt;
  if (!response.ok) {
    const connStatus = mapFailureStatus(response.status);
    const detail = await extractApiErrorMessage(response, input.apiKey);
    throw new SubqApiError(
      connStatus,
      response.status === 401 || response.status === 403
        ? 401
        : response.status === 429
          ? 429
          : 502,
      `SubQ rechazó la solicitud (${response.status}): ${detail}`,
      response.status
    );
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  const rawContent = payload.choices?.[0]?.message?.content;
  if (!rawContent || typeof rawContent !== 'string') {
    throw new SubqApiError('ERROR', 502, 'SubQ devolvió una respuesta vacía sin contenido analizable.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripMarkdownJsonFence(rawContent));
  } catch {
    throw new SubqApiError('ERROR', 502, 'La respuesta de SubQ no contenía JSON estructural válido.');
  }

  const validated = subqResponseEnvelopeSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new SubqApiError('ERROR', 502, 'El JSON devuelto por SubQ no cumple el esquema esperado.');
  }

  const data = validated.data;
  const rawCompactRows = data.rows ?? data.r ?? [];
  const normalizedRecords: SubqExtractedRecord[] = [
    ...(data.records ?? []).map(r => normalizeFullRecord(r, input.catalog)),
    ...rawCompactRows.map(r => normalizeCompactRowToRecord(r, input.catalog)),
  ];
  const rawCodeMap = data.codeMap ?? data.m ?? {};
  const normalizedCodeMap = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(rawCodeMap)) {
    const cleanKey = k.trim();
    if (!cleanKey || cleanKey === '__proto__' || cleanKey === 'constructor' || cleanKey === 'prototype') continue;
    normalizedCodeMap[cleanKey] = resolveCatalogMeta(String(v), '', '', input.catalog).typeCode;
  }

  const warnings = [...(data.warnings ?? data.w ?? [])];
  if (truncatedPrompt) {
    warnings.push(`Texto recortado a 48.000 caracteres desde ${input.text.length} caracteres originales.`);
  }

  const outcome: SubqParseOutcome = {
    model,
    latencyMs,
    promptChars,
    truncatedPrompt,
    cached: false,
    records: normalizedRecords,
    codeMap: normalizedCodeMap,
    rawJson: validated.data,
    warnings,
    usage: payload.usage
      ? {
          promptTokens: payload.usage.prompt_tokens,
          completionTokens: payload.usage.completion_tokens,
          totalTokens: payload.usage.total_tokens,
        }
      : undefined,
  };
  writeSubqCache(cacheKey, outcome);
  return outcome;
};
