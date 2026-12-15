import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildServer,
  createAuditClient,
  createDb,
  createServiceClient,
  getServiceUrl,
  loadConfig,
  loadMigrationsFromDir,
  runMigrations,
} from '@controlpro/platform';
import { createWorkersDirectory } from './directory.js';
import { registerAttendanceRoutes } from './routes.js';

const config = loadConfig('attendance', 4003);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));

const audit = createAuditClient({
  url: config.auditUrl,
  internalToken: config.internalToken,
  service: config.name,
});

const workers = createWorkersDirectory(
  createServiceClient({
    baseUrl: getServiceUrl(config, 'workers'),
    internalToken: config.internalToken,
    serviceName: 'workers',
  }),
);

const app = await buildServer({
  name: 'attendance',
  version: '1.0.0',
  description: 'Asistencia, atrasos e historial del sistema de control de asistencia',
  config,
  db,
  audit,
  internal: true,
  logger: { level: config.logLevel },
});

await registerAttendanceRoutes(app, { workers });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando attendance service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
