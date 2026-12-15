import type { AuthUser } from './auth.js';

/** Cliente HTTP para llamadas entre servicios; nunca comparte la base de datos del otro. */

export interface ServiceClientOptions {
  baseUrl: string;
  internalToken: string;
  timeoutMs?: number;
  serviceName?: string;
}

export interface RequestOptions {
  user?: AuthUser;
  correlationId?: string;
  query?: Record<string, string | number | boolean | undefined>;
  timeoutMs?: number;
}

export class RemoteServiceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;

  constructor(service: string, status: number, code: string, message: string, body: unknown) {
    super(`${service} respondió ${status} (${code}): ${message}`);
    this.name = 'RemoteServiceError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export interface ServiceClient {
  get<T>(path: string, options?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T>;
  delete<T>(path: string, options?: RequestOptions): Promise<T>;
}

interface ErrorPayload {
  error?: { code?: string; message?: string };
}

const parseError = (body: unknown, status: number): { code: string; message: string } => {
  if (body && typeof body === 'object' && 'error' in body) {
    const payload = body as ErrorPayload;
    return {
      code: payload.error?.code ?? `HTTP_${status}`,
      message: payload.error?.message ?? `Error HTTP ${status}`,
    };
  }
  return {
    code: `HTTP_${status}`,
    message: typeof body === 'string' && body ? body : `Error HTTP ${status}`,
  };
};

export const createServiceClient = (options: ServiceClientOptions): ServiceClient => {
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const serviceName = options.serviceName ?? baseUrl;

  const request = async <T>(
    method: string,
    path: string,
    body?: unknown,
    requestOptions: RequestOptions = {},
  ): Promise<T> => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(requestOptions.query ?? {})) {
      if (value !== undefined) query.set(key, String(value));
    }
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-internal-token': options.internalToken,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (requestOptions.correlationId) headers['x-correlation-id'] = requestOptions.correlationId;
    const user = requestOptions.user;
    if (user) {
      headers['x-user-id'] = user.id;
      headers['x-user-username'] = user.username;
      headers['x-user-role'] = user.role;
      headers['x-user-permissions'] = user.permissions.join(',');
      headers['x-user-departments'] = user.departmentIds.join(',');
    }
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}${suffix}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(requestOptions.timeoutMs ?? options.timeoutMs ?? 5_000),
      });
    } catch (error) {
      throw new RemoteServiceError(
        serviceName,
        503,
        'DEPENDENCY_UNAVAILABLE',
        error instanceof Error ? error.message : 'servicio no disponible',
        null,
      );
    }
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (!response.ok) {
      const { code, message } = parseError(parsed, response.status);
      throw new RemoteServiceError(serviceName, response.status, code, message, parsed);
    }
    return parsed as T;
  };

  return {
    get: (path, requestOptions) => request('GET', path, undefined, requestOptions),
    post: (path, body, requestOptions) => request('POST', path, body, requestOptions),
    put: (path, body, requestOptions) => request('PUT', path, body, requestOptions),
    patch: (path, body, requestOptions) => request('PATCH', path, body, requestOptions),
    delete: (path, requestOptions) => request('DELETE', path, undefined, requestOptions),
  };
};
