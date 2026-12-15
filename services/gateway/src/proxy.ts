/** Enrutamiento del gateway hacia los microservicios y reenvío de identidad confiable. */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HttpError, NotFoundError, UnauthorizedError, getServiceUrl, verifyAccessToken } from '@controlpro/platform';
import type { ServiceConfig } from '@controlpro/platform';

interface GatewayRoute {
  prefix: string;
  service: string;
}

/** Prefijos públicos; el más largo gana para permitir rutas anidadas en el futuro. */
const ROUTES: GatewayRoute[] = [
  { prefix: '/api/v1/auth', service: 'identity' },
  { prefix: '/api/v1/users', service: 'identity' },
  { prefix: '/api/v1/roles', service: 'identity' },
  { prefix: '/api/v1/permissions', service: 'identity' },
  { prefix: '/api/v1/workers', service: 'workers' },
  { prefix: '/api/v1/departments', service: 'workers' },
  { prefix: '/api/v1/areas', service: 'workers' },
  { prefix: '/api/v1/positions', service: 'workers' },
  { prefix: '/api/v1/shifts', service: 'workers' },
  { prefix: '/api/v1/schedules', service: 'workers' },
  { prefix: '/api/v1/attendance', service: 'attendance' },
  { prefix: '/api/v1/absences', service: 'absences' },
  { prefix: '/api/v1/calendar', service: 'calendar' },
  { prefix: '/api/v1/imports', service: 'imports' },
  { prefix: '/api/v1/reports', service: 'reports' },
  { prefix: '/api/v1/audit', service: 'audit' },
].sort((a, b) => b.prefix.length - a.prefix.length);

const PUBLIC_API_PATHS = new Set(['/api/v1/auth/login', '/api/v1/auth/refresh']);

export const pathOnly = (url: string): string => url.split('?')[0] ?? url;

export const isPublicApiPath = (url: string): boolean => PUBLIC_API_PATHS.has(pathOnly(url));

export const resolveService = (url: string): string | null => {
  const path = pathOnly(url);
  const route = ROUTES.find((item) => path === item.prefix || path.startsWith(`${item.prefix}/`));
  return route?.service ?? null;
};

const forwardedRequestHeaders = (request: FastifyRequest): Headers => {
  const headers = new Headers();
  for (const name of ['accept', 'accept-language', 'content-type', 'if-none-match', 'if-modified-since', 'user-agent']) {
    const value = request.headers[name];
    if (typeof value === 'string' && value !== '') headers.set(name, value);
  }
  return headers;
};

const identityHeaders = (request: FastifyRequest, config: ServiceConfig, headers: Headers): void => {
  headers.set('x-internal-token', config.internalToken);
  headers.set('x-correlation-id', request.correlationId);
  const user = request.user;
  if (!user) return;
  headers.set('x-user-id', user.id);
  headers.set('x-user-username', user.username);
  headers.set('x-user-role', user.role);
  headers.set('x-user-permissions', user.permissions.join(','));
  headers.set('x-user-departments', user.departmentIds.join(','));
};

const forwardResponse = async (
  request: FastifyRequest,
  reply: FastifyReply,
  service: string,
  response: Response,
): Promise<unknown> => {
  reply.status(response.status);
  reply.header('x-gateway-service', service);
  for (const name of ['content-type', 'content-disposition', 'cache-control', 'etag', 'last-modified', 'location']) {
    const value = response.headers.get(name);
    if (value) reply.header(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) reply.header('set-cookie', cookies);

  if (request.method === 'HEAD' || response.status === 204 || response.status === 304) {
    return reply.send();
  }
  const contentType = response.headers.get('content-type') ?? '';
  const textual =
    contentType.includes('json') ||
    contentType.startsWith('text/') ||
    contentType.includes('csv') ||
    contentType.includes('xml');
  if (textual) return reply.send(await response.text());
  return reply.send(Buffer.from(await response.arrayBuffer()));
};

export const registerAuthHook = (app: FastifyInstance, config: ServiceConfig): void => {
  app.addHook('onRequest', async (request, reply) => {
    const incoming = request.headers['x-correlation-id'];
    request.correlationId =
      typeof incoming === 'string' && incoming.length <= 128 ? incoming : request.id;
    reply.header('x-correlation-id', request.correlationId);

    if (!pathOnly(request.url).startsWith('/api/v1/') || isPublicApiPath(request.url)) return;

    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Token de acceso requerido');
    }
    try {
      const claims = await verifyAccessToken(authorization.slice(7), config.jwtSecret, {
        issuer: config.jwtIssuer,
      });
      request.user = {
        id: claims.sub,
        username: claims.username,
        role: claims.role,
        permissions: claims.permissions,
        departmentIds: claims.departmentIds,
      };
    } catch {
      throw new UnauthorizedError('Token inválido o expirado');
    }
  });
};

export const registerProxyRoutes = (
  app: FastifyInstance,
  config: ServiceConfig,
  options: { timeoutMs: number },
): void => {
  app.all('/api/v1/*', { schema: { hide: true } }, async (request, reply) => {
    const service = resolveService(request.url);
    if (!service) throw new NotFoundError('Ruta', pathOnly(request.url));

    const target = new URL(request.url, getServiceUrl(config, service));
    const headers = forwardedRequestHeaders(request);
    identityHeaders(request, config, headers);

    const body =
      request.method !== 'GET' && request.method !== 'HEAD' && request.body !== undefined
        ? (request.body as Buffer)
        : undefined;

    let response: Response;
    try {
      response = await fetch(target, {
        method: request.method,
        headers,
        body,
        signal: AbortSignal.timeout(options.timeoutMs),
        redirect: 'manual',
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new HttpError(504, 'GATEWAY_TIMEOUT', `El servicio ${service} no respondió a tiempo`);
      }
      throw new HttpError(502, 'BAD_GATEWAY', `No se pudo contactar el servicio ${service}`);
    }

    return forwardResponse(request, reply, service, response);
  });

  app.all('/internal/*', { schema: { hide: true } }, async (request) => {
    throw new NotFoundError('Ruta', pathOnly(request.url));
  });
};
