import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { createPool } from './client.js';
import { runMigrations } from './migrate.js';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const migrationsDir = fileURLToPath(new URL('../../drizzle', import.meta.url));
const client = await pool.connect();

try {
  // Un único PoolClient garantiza que pg_advisory_lock y BEGIN/COMMIT corran en la misma sesión.
  const applied = await runMigrations({
    exec: async sql => { await client.query(sql); },
    query: async (sql: string, params?: unknown[]) => {
      const result = await client.query(sql, params);
      return { rows: result.rows };
    },
  }, migrationsDir);
  process.stdout.write(JSON.stringify({ level: 'info', module: 'db:migrate', applied }) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({
    level: 'error',
    module: 'db:migrate',
    message: error instanceof Error ? error.message : String(error),
  }) + '\n');
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
