import { z } from 'zod';

export const SUBQ_DEFAULT_ENDPOINT = 'https://api.subq.ai/v1';
export const SUBQ_DEFAULT_MODEL = 'subq-savant-1.4';
export const SUBQ_SUPPORTED_MODELS = ['subq-savant-1.4', 'subq-savant-latest'] as const;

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
  records: SubqExtractedRecord[];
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
  records: z.array(subqExtractedSchema).default([]),
  warnings: z.array(z.string()).default([]),
});

const BLOCKED_HOSTS_REGEX = /^(169\.254\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0$|\[::)/i;

/** Valida que el endpoint IA use HTTPS seguro (o localhost solo en NODE_ENV=test). */
export const validateSubqEndpointUrl = (rawUrl: string, allowLocalInTest: boolean): string => {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL de endpoint SubQ inválida.');
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:') {
    if (!(allowLocalInTest && parsed.protocol === 'http:' && isLocal)) {
      throw new Error('El endpoint de SubQ debe usar protocolo HTTPS.');
    }
  }
  if (!isLocal && BLOCKED_HOSTS_REGEX.test(hostname)) {
    throw new Error('Host no permitido para integración externa.');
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
    const chatRes = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 1,
        reasoning_effort: 'low',
        messages: [
          {
            role: 'user',
            content: 'Confirma disponibilidad respondiendo exactamente: {"ok":true}',
          },
        ],
      }),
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
  catalog: Array<{ code: string; name: string; baseStatus: string }>;
  workersHint?: Array<{ rut: string; name: string; section: string }>;
  referenceYear?: number;
}

export class SubqApiError extends Error {
  constructor(
    public readonly connectionStatus: SubqConnectionStatus,
    public readonly httpStatus: number,
    message: string
  ) {
    super(message);
    this.name = 'SubqApiError';
  }
}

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
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 90_000, 100), 120_000);
  const startedAt = Date.now();

  const systemPrompt = [
    'Eres un analista experto en control de asistencia laboral en Chile.',
    'Extrae todas las novedades diarias o rangos de fechas presentes en el texto entregado (correos Outlook o tablas).',
    'Responde EXCLUSIVAMENTE con un objeto JSON válido con la forma: {"records":[...],"warnings":[...]}.',
    'Cada elemento de "records" debe incluir: workerName, rut, section, date (YYYY-MM-DD si es día único o vacío), dateStart (YYYY-MM-DD), dateEnd (YYYY-MM-DD), typeCode, typeName, status (uno de: PRESENT, ABSENT, LATE, LICENSE, VACATION, PERMIT), reason, observations, documentRef, missingInfo (array de campos faltantes o ambiguos), confidence (0 a 1).',
    `Año de referencia por defecto: ${input.referenceYear ?? new Date().getFullYear()}.`,
    `Secciones válidas conocidas: ${input.sections.join(', ')}.`,
    `Catálogo de tipos: ${JSON.stringify(input.catalog)}.`,
    input.workersHint?.length
      ? `Nómina referencial (rut|nombre|sección): ${input.workersHint.slice(0, 180).map(w => `${w.rut}|${w.name}|${w.section}`).join('; ')}`
      : '',
    'No inventes datos faltantes; regístralos en missingInfo.',
  ]
    .filter(Boolean)
    .join('\n');

  let response: Response;
  try {
    response = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 1,
        reasoning_effort: 'low',
        response_format: SUBQ_JSON_OBJECT_FORMAT,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: input.text.slice(0, 48_000) },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const connStatus = mapFailureStatus(undefined, error);
    const detail = error instanceof Error ? sanitizeErrorText(error.message, input.apiKey) : 'Error de red';
    throw new SubqApiError(
      connStatus,
      connStatus === 'TIMEOUT' ? 504 : 502,
      connStatus === 'TIMEOUT'
        ? `Tiempo de espera agotado al procesar con SubQ (${timeoutMs} ms).`
        : `Error de red llamando a SubQ: ${detail}`
    );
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
      `SubQ rechazó la solicitud (${response.status}): ${detail}`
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

  return {
    model,
    latencyMs,
    records: validated.data.records,
    rawJson: validated.data,
    warnings: validated.data.warnings,
    usage: payload.usage
      ? {
          promptTokens: payload.usage.prompt_tokens,
          completionTokens: payload.usage.completion_tokens,
          totalTokens: payload.usage.total_tokens,
        }
      : undefined,
  };
};
