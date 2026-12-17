import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import * as schema from './db/schema.js';
import { buildApp } from './app.js';
import type { AppDb } from './db/client.js';
import { ensureDefaultCatalog } from './modules/catalog/repository.js';
import {
  ensureAllSectionSchedules,
  ensureDefaultWorkSchedules,
  ensureOfficialChileanHolidays,
} from './modules/schedules/repository.js';
import { ensureSection } from './modules/sections/repository.js';

const DEFAULT_SECTIONS = ['Extrusión', 'Sellado', 'Alusa', 'Recuperado', 'Mantenimiento', 'Bodega'];

interface InstanceSecrets {
  authSecret: string;
  aiEncryptionSecret: string;
}

const loadOrCreateSecrets = (dataRoot: string): InstanceSecrets => {
  const secretsFile = join(dataRoot, '.instance-secrets.json');
  if (existsSync(secretsFile)) {
    try {
      const parsed = JSON.parse(readFileSync(secretsFile, 'utf8')) as Partial<InstanceSecrets>;
      if (parsed.authSecret && parsed.authSecret.length >= 32 && parsed.aiEncryptionSecret && parsed.aiEncryptionSecret.length >= 32) {
        return { authSecret: parsed.authSecret, aiEncryptionSecret: parsed.aiEncryptionSecret };
      }
    } catch {
      // Regenerar archivo corrupto o incompleto
    }
  }
  const generated: InstanceSecrets = {
    authSecret: crypto.randomBytes(32).toString('hex'),
    aiEncryptionSecret: crypto.randomBytes(32).toString('hex'),
  };
  writeFileSync(secretsFile, JSON.stringify(generated), { mode: 0o600 });
  return generated;
};

/**
 * Arranque autónomo Zero Dependencies para distribuciones Debug / Portable / Instalador:
 * levanta API + SPA web estática sobre un único puerto con PostgreSQL embebido persistente (PGlite).
 */
const baseDir = fileURLToPath(new URL('..', import.meta.url));
const defaultPgliteDir = resolve(baseDir, '..', '..', 'data', 'pglite');
const resolvedPgliteDir = resolve(process.env.PGLITE_DATA_DIR ?? defaultPgliteDir);
const dataRoot = dirname(resolvedPgliteDir);
mkdirSync(resolvedPgliteDir, { recursive: true });
mkdirSync(dataRoot, { recursive: true });

const defaultWebDir = resolve(baseDir, '..', 'web');
const resolvedWebDir = process.env.STATIC_WEB_DIR ? resolve(process.env.STATIC_WEB_DIR) : defaultWebDir;
const secrets = loadOrCreateSecrets(dataRoot);
const port = process.env.PORT ?? '4173';
const host = process.env.HOST ?? '127.0.0.1';

const config = loadConfig({
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? 'production',
  HOST: host,
  PORT: port,
  CORS_ORIGIN: process.env.CORS_ORIGIN ?? `http://${host}:${port},http://localhost:${port},http://127.0.0.1:${port}`,
  STATIC_WEB_DIR: existsSync(resolvedWebDir) ? resolvedWebDir : undefined,
  AUTH_SECRET: process.env.AUTH_SECRET ?? secrets.authSecret,
  AI_ENCRYPTION_SECRET: process.env.AI_ENCRYPTION_SECRET ?? secrets.aiEncryptionSecret,
  AUTH_ALLOW_DEV_LOGIN: process.env.AUTH_ALLOW_DEV_LOGIN ?? 'true',
  STANDALONE_MODE: 'true',
});

const client = new PGlite(resolvedPgliteDir);
await client.waitReady;

const migrationsDir = resolve(baseDir, 'drizzle');
await runMigrations({
  exec: async sql => { await client.exec(sql); },
  query: async (sql, params) => {
    const result = await client.query(sql, params);
    return { rows: result.rows };
  },
}, migrationsDir);

const db = drizzle(client, { schema });
const typedDb = db as unknown as AppDb;
for (const section of DEFAULT_SECTIONS) await ensureSection(typedDb, section);
await ensureDefaultCatalog(typedDb);
await ensureDefaultWorkSchedules(typedDb);
await ensureAllSectionSchedules(typedDb);
const curYear = new Date().getFullYear();
await ensureOfficialChileanHolidays(typedDb, [curYear - 1, curYear, curYear + 1]);

const app = await buildApp({ db: typedDb, config, logger: true });

let shuttingDown = false;
const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'Cerrando ControlProCambiaso...');
  try {
    await app.close();
  } finally {
    await client.close();
  }
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

if (process.env.CONTROLPRO_STDIN_SHUTDOWN === 'true') {
  process.stdin.resume();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    if (String(chunk).includes('SHUTDOWN')) void shutdown('STDIN_SHUTDOWN');
  });
  process.stdin.on('end', () => void shutdown('STDIN_EOF'));
}

await app.listen({ port: config.PORT, host: config.HOST });
app.log.info({ url: `http://${config.HOST}:${config.PORT}`, dataDir: resolvedPgliteDir }, 'ControlProCambiaso autónomo listo');
