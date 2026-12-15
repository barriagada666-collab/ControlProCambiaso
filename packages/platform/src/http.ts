import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { z, ZodError } from 'zod';
import { verifyAccessToken, type AuthUser } from './auth.js';
import { noopAuditClient, type AuditClient } from './audit.js';
import type { ServiceConfig } from './config.js';
import type { Db } from './db.js';
import { ForbiddenError, HttpError, UnauthorizedError, toErrorBody } from './errors.js';
import { hasPermission, isRole, type Permission } from './rbac.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
    correlationId: string;
  }
  interface FastifyInstance {
    db: Db;
    config: ServiceConfig;
    audit: AuditClient;
  }
}

export interface BuildServerOptions {
  name: string;
  version?: string;
  description?: string;
  config: ServiceConfig;
  db: Db;
  audit?: AuditClient;
  /** Servicio interno: exige token interno y confía en las cabeceras del gateway. */
  internal?: boolean;
  logger?: boolean | { level: string };
  /** Tamaño máximo del cuerpo de una solicitud (por defecto el de Fastify). */
  bodyLimit?: number;
}

const header = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

const splitList = (value: string | undefined): string[] =>
  value ? value.split(',').map((item) => item.trim()).filter(Boolean) : [];

const isPublicPath = (url: string): boolean => {
  const path = url.split('?')[0] ?? url;
  return (
    path === '/health' ||
    path === '/ready' ||
    path === '/openapi.json' ||
    path === '/docs' ||
    path.startsWith('/docs/')
  );
};

/** Rutas internas entre microservicios: únicas donde un actor SERVICE omite RBAC. */
const isInternalRequest = (request: FastifyRequest): boolean =>
  (request.url.split('?')[0] ?? request.url).startsWith('/internal/');

export const buildServer = async (options: BuildServerOptions): Promise<FastifyInstance> => {
  const app = Fastify({
    logger: options.logger ?? false,
    genReqId: () => randomUUID(),
    ...(options.bodyLimit ? { bodyLimit: options.bodyLimit } : {}),
  });

  app.decorate('db', options.db);
  app.decorate('config', options.config);
  app.decorate('audit', options.audit ?? noopAuditClient);
  app.decorateRequest('user', null);
  app.decorateRequest('correlationId', '');

  await app.register(cors, {
    origin: options.config.corsOrigin === '*' ? true : options.config.corsOrigin.split(','),
    credentials: true,
  });
  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: `${options.name} API`,
        description: options.description ?? 'Sistema Integral de Control de Asistencia',
        version: options.version ?? '1.0.0',
      },
      tags: [{ name: 'sistema', description: 'Salud y disponibilidad del servicio' }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  // Contrato OpenAPI del servicio; el gateway lo agrega en su documentación única.
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  app.addHook('onRequest', async (request, reply) => {
    const incoming = header(request, 'x-correlation-id');
    request.correlationId = incoming && incoming.length <= 128 ? incoming : request.id;
    reply.header('x-correlation-id', request.correlationId);
    if (isPublicPath(request.url)) return;

    if (options.internal) {
      if (header(request, 'x-internal-token') !== options.config.internalToken) {
        throw new UnauthorizedError('Token interno inválido o ausente');
      }
      const userId = header(request, 'x-user-id');
      const role = header(request, 'x-user-role');
      request.user = userId
        ? {
            id: userId,
            username: header(request, 'x-user-username') ?? 'usuario',
            role: isRole(role) ? role : 'SERVICE',
            permissions: splitList(header(request, 'x-user-permissions')),
            departmentIds: splitList(header(request, 'x-user-departments')),
          }
        : { id: 'service', username: 'service', role: 'SERVICE', permissions: [], departmentIds: [] };
      return;
    }

    const authorization = header(request, 'authorization');
    if (authorization?.startsWith('Bearer ')) {
      try {
        const claims = await verifyAccessToken(authorization.slice(7), options.config.jwtSecret, {
          issuer: options.config.jwtIssuer,
        });
        request.user = {
          id: claims.sub,
          username: claims.username,
          role: claims.role,
          permissions: claims.permissions,
          departmentIds: claims.departmentIds,
        };
      } catch {
        request.user = null;
      }
    }
  });

  app.get('/health', { schema: { tags: ['sistema'], summary: 'Estado del proceso' } }, async () => ({
    status: 'ok',
    service: options.name,
    version: options.version ?? '1.0.0',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  }));

  app.get('/ready', { schema: { tags: ['sistema'], summary: 'Disponibilidad de la base de datos' } }, async () => {
    await app.db.query('SELECT 1');
    return { status: 'ready', service: options.name, database: app.db.kind };
  });

  app.setNotFoundHandler((request, reply) => {
    void reply
      .status(404)
      .send(toErrorBody('NOT_FOUND', `Ruta ${request.method} ${request.url} no encontrada`, request.correlationId));
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof ZodError) {
      void reply
        .status(400)
        .send(toErrorBody('VALIDATION_ERROR', 'Datos inválidos', request.correlationId, error.issues));
      return;
    }
    if (error instanceof HttpError) {
      void reply
        .status(error.statusCode)
        .send(toErrorBody(error.code, error.message, request.correlationId, error.details));
      return;
    }
    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 ? error.statusCode : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error, correlationId: request.correlationId }, 'Error no controlado');
    }
    void reply
      .status(statusCode)
      .send(
        toErrorBody(
          statusCode >= 500 ? 'INTERNAL_ERROR' : (error.code ?? 'REQUEST_ERROR'),
          statusCode >= 500 ? 'Error interno del servidor' : error.message,
          request.correlationId,
        ),
      );
  });

  return app;
};

export const requireAuth = async (request: FastifyRequest): Promise<void> => {
  if (!request.user || request.user.role === 'SERVICE') throw new UnauthorizedError();
};

export const requirePermission =
  (permission: Permission) =>
  async (request: FastifyRequest): Promise<void> => {
    if (!request.user) throw new UnauthorizedError();
    if (request.user.role === 'SERVICE' && isInternalRequest(request)) return;
    if (!hasPermission(request.user, permission)) {
      throw new ForbiddenError(`Falta el permiso ${permission}`);
    }
  };

export const requireRole =
  (...roles: Array<AuthUser['role']>) =>
  async (request: FastifyRequest): Promise<void> => {
    if (!request.user) throw new UnauthorizedError();
    if (request.user.role === 'SERVICE' && isInternalRequest(request)) return;
    if (!roles.includes(request.user.role)) throw new ForbiddenError('Perfil no autorizado');
  };

/** Restricción por departamento para supervisores; `null` significa sin restricción. */
export const departmentScope = (user: AuthUser | null): string[] | null =>
  user?.role === 'SUPERVISOR' ? user.departmentIds : null;

export const canAccessDepartment = (user: AuthUser | null, departmentId: string | null): boolean => {
  const scope = departmentScope(user);
  if (scope === null || !departmentId) return true;
  return scope.includes(departmentId);
};

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

export type Pagination = z.infer<typeof paginationSchema>;

export const paginationMeta = (pagination: Pagination, total: number) => ({
  page: pagination.page,
  pageSize: pagination.pageSize,
  total,
  totalPages: Math.max(1, Math.ceil(total / pagination.pageSize)),
});
