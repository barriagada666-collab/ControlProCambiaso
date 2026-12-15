/** Agrega los documentos OpenAPI de los microservicios en un solo contrato público. */

export interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string; description?: string };
  servers?: Array<{ url: string; description?: string }>;
  tags?: Array<{ name: string; description?: string }>;
  paths: Record<string, unknown>;
  components?: {
    schemas?: Record<string, unknown>;
    securitySchemes?: Record<string, unknown>;
  };
  security?: Array<Record<string, string[]>>;
}

interface RemoteSpec {
  paths?: Record<string, unknown>;
  tags?: Array<{ name: string; description?: string }>;
  components?: { schemas?: Record<string, unknown> };
}

export interface AggregateResult {
  document: OpenApiDocument;
  available: string[];
  unavailable: string[];
}

const SCHEMA_REF = '#/components/schemas/';
const IGNORED_PATH = /^\/(internal|health|ready|docs|openapi\.json)(\/|$)/;

/** Renombra las referencias locales para que dos servicios no colisionen al fusionarse. */
const renameRefs = (value: unknown, prefix: string): unknown => {
  if (Array.isArray(value)) return value.map((item) => renameRefs(item, prefix));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        if (key === '$ref' && typeof item === 'string' && item.startsWith(SCHEMA_REF)) {
          return [key, `${SCHEMA_REF}${prefix}_${item.slice(SCHEMA_REF.length)}`];
        }
        return [key, renameRefs(item, prefix)];
      }),
    );
  }
  return value;
};

const fetchSpec = async (
  baseUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<RemoteSpec | null> => {
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/openapi.json`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return (await response.json()) as RemoteSpec;
  } catch {
    return null;
  }
};

export const aggregateOpenApi = async (
  serviceUrls: Record<string, string>,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<AggregateResult> => {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 1500;
  const document: OpenApiDocument = {
    openapi: '3.0.3',
    info: {
      title: 'ControlPro Cambiaso API',
      version: '1.0.0',
      description:
        'Punto de entrada único al Sistema Integral de Control de Asistencia e Inasistencia. ' +
        'Cada ruta es enrutada a su microservicio y protegida con JWT y RBAC.',
    },
    servers: [{ url: '/', description: 'API Gateway' }],
    tags: [{ name: 'gateway', description: 'Salud y documentación del gateway' }],
    paths: {},
    components: {
      schemas: {},
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    security: [{ bearerAuth: [] }],
  };

  const available: string[] = [];
  const unavailable: string[] = [];
  const names = Object.keys(serviceUrls).sort();

  await Promise.all(
    names.map(async (name) => {
      const spec = await fetchSpec(serviceUrls[name] ?? '', fetchImpl, timeoutMs);
      if (!spec) {
        unavailable.push(name);
        return;
      }
      available.push(name);
      for (const [path, item] of Object.entries(spec.paths ?? {})) {
        if (IGNORED_PATH.test(path) || document.paths[path] !== undefined) continue;
        document.paths[path] = renameRefs(item, name);
      }
      for (const [schemaName, schema] of Object.entries(spec.components?.schemas ?? {})) {
        document.components!.schemas![`${name}_${schemaName}`] = renameRefs(schema, name);
      }
      for (const tag of spec.tags ?? []) {
        if (!document.tags!.some((existing) => existing.name === tag.name)) document.tags!.push(tag);
      }
    }),
  );

  document.tags!.sort((a, b) => a.name.localeCompare(b.name));
  available.sort();
  unavailable.sort();
  return { document, available, unavailable };
};
