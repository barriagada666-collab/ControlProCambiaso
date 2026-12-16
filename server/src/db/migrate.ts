import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ejecuta las migraciones SQL de `drizzle/` una sola vez, registrándolas en
 * `_migrations`. Cada migración corre en transacción y con lock de asesoría
 * para tolerar arranques concurrentes.
 */
export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

const MIGRATION_LOCK_KEY = 42081101;

export const runMigrations = async (executor: SqlExecutor, migrationsDir: string): Promise<number> => {
  let locked = false;
  try {
    await executor.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    locked = true;
  } catch {
    // Algunos motores embebidos pueden no requerir lock externo; la transacción sigue protegiendo.
  }

  try {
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

      await executor.exec('BEGIN');
      try {
        await executor.exec(sql);
        await executor.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
        await executor.exec('COMMIT');
        applied++;
      } catch (error) {
        await executor.exec('ROLLBACK').catch(() => {});
        throw new Error(`Fallo aplicando migración ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return applied;
  } finally {
    if (locked) {
      await executor.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => {});
    }
  }
};
