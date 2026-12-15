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
import { ensureBootstrapAdmin } from './bootstrap.js';
import { registerIdentityRoutes } from './routes.js';

const config = loadConfig('identity', 4001);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));
await ensureBootstrapAdmin(db);

const audit = createAuditClient({
  url: config.auditUrl,
  internalToken: config.internalToken,
  service: config.name,
});

const app = await buildServer({
  name: 'identity',
  version: '1.0.0',
  description: 'Identidad, autenticación y RBAC del sistema de asistencia',
  config,
  db,
  audit,
  internal: true,
  logger: { level: config.logLevel },
});

await registerIdentityRoutes(app, {
  workers: createServiceClient({
    baseUrl: getServiceUrl(config, 'workers'),
    internalToken: config.internalToken,
    serviceName: 'workers',
  }),
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando identity service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
