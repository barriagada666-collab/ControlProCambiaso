import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildServer,
  createDb,
  loadConfig,
  loadMigrationsFromDir,
  runMigrations,
} from '@controlpro/platform';
import { registerAuditRoutes } from './routes.js';

const config = loadConfig('audit', 4008);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));

const app = await buildServer({
  name: 'audit',
  version: '1.0.0',
  description: 'Auditoría y trazabilidad del Sistema Integral de Control de Asistencia',
  config,
  db,
  internal: true,
  logger: { level: config.logLevel },
});

await registerAuditRoutes(app);

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando audit service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
