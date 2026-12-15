import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildServer,
  createAuditClient,
  createDb,
  loadConfig,
  loadMigrationsFromDir,
  runMigrations,
} from '@controlpro/platform';
import { registerWorkersRoutes } from './routes.js';

const config = loadConfig('workers', 4002);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));

const audit = createAuditClient({
  url: config.auditUrl,
  internalToken: config.internalToken,
  service: config.name,
});

const app = await buildServer({
  name: 'workers',
  version: '1.0.0',
  description: 'Trabajadores, organización y catálogos del sistema de asistencia',
  config,
  db,
  audit,
  internal: true,
  logger: { level: config.logLevel },
});

await registerWorkersRoutes(app);

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando workers service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
