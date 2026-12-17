import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { sql } from 'drizzle-orm';
import type { AppConfig } from './config';
import type { AppDb } from './db/client';
import { registerAuth } from './plugins/auth';
import { registerErrorHandler } from './plugins/errors';
import { registerAttendanceRoutes } from './modules/attendance/routes';
import { registerBackupRoutes } from './modules/backup/routes';
import { registerAiRoutes } from './modules/ai/routes';
import { registerAdminRoutes } from './modules/admin/routes';
import { registerCatalogRoutes } from './modules/catalog/routes';
import { registerImportRoutes } from './modules/imports/routes';
import { registerSectionRoutes } from './modules/sections/routes';
import { registerScheduleRoutes } from './modules/schedules/routes';
import { registerWorkerRoutes } from './modules/workers/routes';

export interface BuildAppOptions {
  db: AppDb;
  config: AppConfig;
  logger?: boolean;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const buildApp = async ({ db, config, logger = false }: BuildAppOptions): Promise<FastifyInstance> => {
  const app = Fastify({
    logger: logger
      ? {
          level: config.LOG_LEVEL,
          redact: ['req.headers.authorization', 'req.headers.cookie'],
        }
      : false,
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: config.CORS_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean),
    credentials: true,
  });

  registerErrorHandler(app);
  await registerAuth(app, config);

  // Registro de auditoría y tiempos de respuesta para operaciones de escritura.
  app.addHook('onResponse', async (request, reply) => {
    if (!MUTATION_METHODS.has(request.method)) return;
    request.log.info(
      {
        audit: true,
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
  registerAiRoutes(app, db, config);
  registerAdminRoutes(app, db);

  return app;
};
