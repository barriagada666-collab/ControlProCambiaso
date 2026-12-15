import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { OpenAPIV3 } from 'openapi-types';
import { HttpError, toErrorBody, type ServiceConfig } from '@controlpro/platform';
import { aggregateOpenApi } from './openapi.js';
import { registerAuthHook, registerProxyRoutes } from './proxy.js';

export interface GatewayOptions {
  logger?: boolean | { level: string };
  proxyTimeoutMs?: number;
  rateLimitMax?: number;
  rateLimitWindow?: string;
  openApiTimeoutMs?: number;
}

const corsOrigin = (config: ServiceConfig): boolean | string[] =>
  config.corsOrigin === '*' ? true : config.corsOrigin.split(',');

export const buildGateway = async (
  config: ServiceConfig,
  options: GatewayOptions = {},
): Promise<FastifyInstance> => {
  const app = Fastify({
    logger: options.logger ?? { level: config.logLevel },
    genReqId: () => randomUUID(),
  });

  app.decorateRequest('user', null);
  app.decorateRequest('correlationId', '');

  await app.register(cors, { origin: corsOrigin(config), credentials: true });

  // El gateway no interpreta los cuerpos: los reenvía byte a byte a su servicio.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  registerAuthHook(app, config);

  await app.register(rateLimit, {
    global: true,
    max: options.rateLimitMax ?? Number(process.env.RATE_LIMIT_MAX ?? 300),
    timeWindow: options.rateLimitWindow ?? '1 minute',
    keyGenerator: (request) => request.user?.id ?? request.ip,
    errorResponseBuilder: (_request, context) =>
      new HttpError(
        429,
        'RATE_LIMITED',
        `Demasiadas solicitudes. Reintente en ${context.after}`,
      ),
  });

  const aggregate = await aggregateOpenApi(config.serviceUrls, {
    timeoutMs: options.openApiTimeoutMs ?? 1500,
  });
  if (aggregate.unavailable.length > 0) {
    app.log.warn(
      { unavailable: aggregate.unavailable },
      'Documentación OpenAPI incompleta: servicios no disponibles al iniciar',
    );
  }
  await app.register(swagger, {
    openapi: aggregate.document as unknown as Partial<OpenAPIV3.Document>,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.get(
    '/health',
    { schema: { tags: ['gateway'], summary: 'Estado del proceso del gateway' } },
    async () => ({
      status: 'ok',
      service: 'gateway',
      version: '1.0.0',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    }),
  );

  app.get(
    '/ready',
    { schema: { tags: ['gateway'], summary: 'Disponibilidad del punto de entrada' } },
    async () => ({
      status: 'ready',
      service: 'gateway',
      upstreams: Object.keys(config.serviceUrls).length,
    }),
  );

  app.get(
    '/openapi.json',
    { schema: { hide: true } },
    async () => app.swagger(),
  );

  registerProxyRoutes(app, config, {
    timeoutMs: options.proxyTimeoutMs ?? Number(process.env.PROXY_TIMEOUT_MS ?? 15_000),
  });

  app.addHook('onResponse', async (request, reply) => {
    if (!request.url.startsWith('/api/v1/')) return;
    request.log.info(
      {
        method: request.method,
        url: request.url,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
        userId: request.user?.id,
        correlationId: request.correlationId,
        upstream: reply.getHeader('x-gateway-service'),
      },
      'Solicitud atendida por el gateway',
    );
  });

  app.setNotFoundHandler((request, reply) => {
    void reply
      .status(404)
      .send(toErrorBody('NOT_FOUND', `Ruta ${request.method} ${request.url} no encontrada`, request.correlationId));
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof HttpError) {
      void reply
        .status(error.statusCode)
        .send(toErrorBody(error.code, error.message, request.correlationId, error.details));
      return;
    }
    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 ? error.statusCode : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error, correlationId: request.correlationId }, 'Error no controlado en el gateway');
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
