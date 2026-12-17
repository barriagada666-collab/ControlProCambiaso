import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { SignJWT } from 'jose';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { AppDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import * as schema from '../db/schema.js';

export const TEST_SECRET = 'test-secret-with-enough-length-123';

export interface TestContext {
  app: FastifyInstance;
  client: PGlite;
  close: () => Promise<void>;
  reset: () => Promise<void>;
}

export const createTestContext = async (envOverrides: Record<string, string> = {}): Promise<TestContext> => {
  const client = new PGlite();
  await client.waitReady;

  const migrationsDir = fileURLToPath(new URL('../../drizzle', import.meta.url));
  await runMigrations({
    exec: async sql => { await client.exec(sql); },
    query: async (sql: string, params?: unknown[]) => {
      const result = await client.query(sql, params);
      return { rows: result.rows };
    },
  }, migrationsDir);

  const db = drizzle(client, { schema });
  const config = loadConfig({
    NODE_ENV: 'test',
    AUTH_SECRET: TEST_SECRET,
    CORS_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    ...envOverrides,
  });
  const app = await buildApp({ db: db as unknown as AppDb, config });
  await app.ready();

  return {
    app,
    client,
    close: async () => { await app.close(); await client.close(); },
    reset: async () => {
      await client.exec(
        'TRUNCATE attendance_history, attendance_records, import_batches, worker_assignments, schedule_exceptions, worker_deletion_backups, configuration_audit_logs, workers, sections RESTART IDENTITY CASCADE',
      );
    },
  };
};

export const tokenFor = async (role: 'ADMIN' | 'SUPERVISOR' | 'VIEWER' = 'ADMIN'): Promise<string> =>
  new SignJWT({ roles: [role], preferred_username: role.toLowerCase() })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(`test-${role}`)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(TEST_SECRET));

export const authHeaders = async (role: 'ADMIN' | 'SUPERVISOR' | 'VIEWER' = 'ADMIN') => ({
  authorization: `Bearer ${await tokenFor(role)}`,
});
