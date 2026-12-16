import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ejecuta las migraciones SQL de `drizzle/` una sola vez, registrándolas en
 * `_migrations`. Funciona tanto con node-postgres como con PGlite.
 */
export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

export const runMigrations = async (executor: SqlExecutor, migrationsDir: string): Promise<number> => {
  await executor.exec(
    'CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())'
  );
  const files = readdirSync(migrationsDir)
    .filter(file => file.endsWith('.sql'))
    .sort();

  let applied = 0;
  for (const file of files) {
    const { rows } = await executor.query('SELECT 1 FROM _migrations WHERE name = $1', [file]);
    if (rows.length > 0) continue;
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    if (!sql.trim()) continue;
    await executor.exec(sql);
    await executor.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
    applied++;
  }
  return applied;
};
