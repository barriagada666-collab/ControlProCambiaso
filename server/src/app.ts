import crypto from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { sql } from 'drizzle-orm';
import type { AppConfig } from './config.js';
import type { AppDb } from './db/client.js';
import { registerAuth } from './plugins/auth.js';
import { registerErrorHandler, tooManyRequests } from './plugins/errors.js';
import { registerAttendanceRoutes } from './modules/attendance/routes.js';
import { registerBackupRoutes } from './modules/backup/routes.js';
import { registerResetRoutes } from './modules/backup/reset.js';
import { registerAiRoutes } from './modules/ai/routes.js';
import { registerAdminRoutes } from './modules/admin/routes.js';
import { registerCatalogRoutes } from './modules/catalog/routes.js';
import { registerImportRoutes } from './modules/imports/routes.js';
import { registerSectionRoutes } from './modules/sections/routes.js';
import { registerScheduleRoutes } from './modules/schedules/routes.js';
import { registerWorkerRoutes } from './modules/workers/routes.js';

export interface BuildAppOptions {
  db: AppDb;
  config: AppConfig;
  logger?: boolean;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

const safeIncomingReqId = (headerValue: unknown): string => {
  if (typeof headerValue === 'string') {
    const clean = headerValue.trim();
    if (/^[A-Za-z0-9_-]{8,64}$/.test(clean)) return clean;
  }
  return crypto.randomUUID();
};

export const buildApp = async ({ db, config, logger = false }: BuildAppOptions): Promise<FastifyInstance> => {
  const isProduction = config.NODE_ENV === 'production';
  const app = Fastify({
    logger: logger
      ? {
          level: config.LOG_LEVEL,
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
            'req.body.apiKey',
          ],
        }
      : false,
    trustProxy: config.TRUST_PROXY === 'true',
    bodyLimit: 2 * 1024 * 1024,
    requestIdHeader: 'x-request-id',
    genReqId: request => safeIncomingReqId(request.headers['x-request-id']),
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: config.CORS_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean),
    credentials: true,
    exposedHeaders: ['X-Request-Id'],
  });

  app.addHook('onSend', async (request, reply) => {
    void reply.header('X-Request-Id', request.id);
  });

  // Límite de peticiones deslizante en memoria sobre rutas costosas (IA y restauraciones masivas)
  const routeHits = new Map<string, { count: number; resetAt: number }>();
  app.addHook('onRequest', async request => {
    const urlPath = request.url.split('?')[0] ?? '';
    const limit =
      urlPath.startsWith('/api/ai/') ? 120
      : urlPath === '/api/backup/restore' ? 20
      : urlPath === '/api/backup/reset' ? 5
      : 0;
    if (!limit) return;
    const now = Date.now();
    if (routeHits.size > 1000) {
      for (const [k, v] of routeHits.entries()) {
        if (v.resetAt <= now) routeHits.delete(k);
      }
      if (routeHits.size > 1500) routeHits.clear();
    }
    const key = `${request.ip}|${urlPath}`;
    const bucket = routeHits.get(key);
    if (!bucket || bucket.resetAt <= now) {
      routeHits.set(key, { count: 1, resetAt: now + 60_000 });
    } else {
      bucket.count++;
      if (bucket.count > limit) throw tooManyRequests();
    }
  });

  registerErrorHandler(app, isProduction);
  await registerAuth(app, config, db);

  // Registro de auditoría y tiempos de respuesta para operaciones de escritura.
  app.addHook('onResponse', async (request, reply) => {
    if (!MUTATION_METHODS.has(request.method)) return;
    request.log.info(
      {
        audit: true,
        requestId: request.id,
        method: request.method,
        route: request.routeOptions?.url ?? request.url,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime * 100) / 100,
        actor: request.user?.username ?? 'anonymous',
        role: request.user?.role ?? null,
      },
      'Operación de escritura procesada'
    );
  });

  app.get('/health', async (_request, reply) => {
    try {
      await db.execute(sql`select 1`);
      return {
        status: 'ok',
        db: 'up',
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      app.log.error({ err: error }, 'Fallo de verificación de base de datos en /health');
      return reply.code(503).send({
        status: 'error',
        db: 'down',
        timestamp: new Date().toISOString(),
      });
    }
  });

  registerWorkerRoutes(app, db);
  registerSectionRoutes(app, db);
  registerCatalogRoutes(app, db);
  registerScheduleRoutes(app, db);
  registerAttendanceRoutes(app, db);
  registerImportRoutes(app, db);
  registerBackupRoutes(app, db);
  registerResetRoutes(app, db, config);
  registerAiRoutes(app, db, config);
  registerAdminRoutes(app, db);

  // Servir build estático del frontend (SPA) en ejecución autónoma Portable / Instalador sin Vite/Nginx,
  // unificado en un único NotFoundHandler junto con respuestas 404 JSON de API.
  const staticRoot = config.STATIC_WEB_DIR ? resolve(config.STATIC_WEB_DIR) : null;
  const hasSpaIndex = Boolean(staticRoot && existsSync(join(staticRoot, 'index.html')));
  const indexHtml = hasSpaIndex && staticRoot ? readFileSync(join(staticRoot, 'index.html')) : null;

  app.setNotFoundHandler((request, reply) => {
    const cleanPath = (request.url.split('?')[0] ?? '/');
    if (cleanPath.startsWith('/api/') || cleanPath === '/api' || cleanPath === '/health' || request.method !== 'GET' || !indexHtml || !staticRoot) {
      return reply.code(404).send({ error: 'Ruta no encontrada', requestId: request.id });
    }
    const rel = cleanPath.replace(/^\/+/, '');
    const candidate = resolve(staticRoot, rel || 'index.html');
    if ((candidate === staticRoot || candidate.startsWith(staticRoot + sep)) && existsSync(candidate) && statSync(candidate).isFile()) {
      const mime = MIME_BY_EXT[extname(candidate).toLowerCase()] ?? 'application/octet-stream';
      const cacheControl = cleanPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      return reply.header('Cache-Control', cacheControl).type(mime).send(readFileSync(candidate));
    }
    return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(indexHtml);
  });

  return app;
};
