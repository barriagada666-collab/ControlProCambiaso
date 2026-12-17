import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import * as schema from './db/schema.js';
import { buildApp } from './app.js';
import type { AppDb } from './db/client.js';
import { ensureDefaultCatalog } from './modules/catalog/repository.js';
import { ensureAllSectionSchedules, ensureDefaultWorkSchedules, ensureOfficialChileanHolidays } from './modules/schedules/repository.js';
import { ensureSection } from './modules/sections/repository.js';

const DEFAULT_SECTIONS = ['Extrusión', 'Sellado', 'Alusa', 'Recuperado', 'Mantenimiento', 'Bodega'];

/**
 * Modo desarrollo sin Docker ni PostgreSQL: levanta la API con PGlite
 * (PostgreSQL embebido en memoria), aplica migraciones y escucha en PORT.
 */
const config = loadConfig({
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  AUTH_SECRET: process.env.AUTH_SECRET ?? 'dev-memory-secret-with-enough-length',
});

const pgliteDir = process.env.PGLITE_DATA_DIR;
let client: PGlite;
if (pgliteDir === 'memory') {
  client = new PGlite();
} else {
  const { mkdirSync } = await import('node:fs');
  const { fileURLToPath: toPath } = await import('node:url');
  const resolvedDir = pgliteDir ?? toPath(new URL('../.pglite-data', import.meta.url));
  mkdirSync(resolvedDir, { recursive: true });
  client = new PGlite(resolvedDir);
}
await client.waitReady;

await runMigrations({
  exec: async sql => { await client.exec(sql); },
  query: async (sql, params) => {
    const result = await client.query(sql, params);
    return { rows: result.rows };
  },
}, fileURLToPath(new URL('../drizzle', import.meta.url)));

const db = drizzle(client, { schema });
const typedDb = db as unknown as AppDb;
for (const section of DEFAULT_SECTIONS) await ensureSection(typedDb, section);
await ensureDefaultCatalog(typedDb);
await ensureDefaultWorkSchedules(typedDb);
await ensureAllSectionSchedules(typedDb);
const curYear = new Date().getFullYear();
await ensureOfficialChileanHolidays(typedDb, [curYear - 1, curYear, curYear + 1]);
const app = await buildApp({ db: typedDb, config, logger: true });

const shutdown = async (): Promise<void> => {
  await app.close();
  await client.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info('API en memoria lista. Usa POST /api/auth/dev-login para obtener un token.');
