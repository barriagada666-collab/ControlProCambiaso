import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config';
import { createPool } from './client';
import { runMigrations } from './migrate';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const migrationsDir = fileURLToPath(new URL('../../drizzle', import.meta.url));

try {
  const applied = await runMigrations({
    exec: async sql => { await pool.query(sql); },
    query: async (sql: string, params?: unknown[]) => {
      const result = await pool.query(sql, params);
      return { rows: result.rows };
    },
  }, migrationsDir);
  console.log(`Migraciones aplicadas: ${applied}`);
} catch (error) {
  console.error('Error aplicando migraciones:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
