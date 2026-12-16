import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { sql } from 'drizzle-orm';
import type { AppConfig } from './config';
import type { AppDb } from './db/client';
import { registerAuth } from './plugins/auth';
import { registerErrorHandler } from './plugins/errors';
import { registerAttendanceRoutes } from './modules/attendance/routes';
import { registerSectionRoutes } from './modules/sections/routes';
import { registerWorkerRoutes } from './modules/workers/routes';

export interface BuildAppOptions {
  db: AppDb;
  config: AppConfig;
  logger?: boolean;
}

export const buildApp = async ({ db, config, logger = false }: BuildAppOptions): Promise<FastifyInstance> => {
  const app = Fastify({
    logger: logger ? { level: config.LOG_LEVEL } : false,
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

  app.get('/health', async () => {
    await db.execute(sql`select 1`);
    return {
      status: 'ok',
      db: 'up',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  });

  registerWorkerRoutes(app, db);
  registerSectionRoutes(app, db);
  registerAttendanceRoutes(app, db);

  return app;
};
