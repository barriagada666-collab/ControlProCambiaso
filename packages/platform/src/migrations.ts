import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from './db.js';

/** Migración versionada: el id ordena y el checksum impide alterar una migración aplicada. */
export interface Migration {
  id: string;
  sql: string;
}

const checksum = (sql: string): string => createHash('sha256').update(sql, 'utf8').digest('hex');

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    migration_id TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

/**
 * Aplica en orden las migraciones pendientes, cada una en su propia transacción.
 * Falla si una migración ya aplicada cambió (checksum distinto).
 */
export const runMigrations = async (db: Db, migrations: readonly Migration[]): Promise<string[]> => {
  await db.exec(CREATE_MIGRATIONS_TABLE);
  const applied = new Map(
    (
      await db.query<{ migration_id: string; checksum: string }>(
        'SELECT migration_id, checksum FROM schema_migrations',
      )
    ).rows.map((row) => [row.migration_id, row.checksum]),
  );
  const sorted = [...migrations].sort((a, b) => a.id.localeCompare(b.id));
  const executed: string[] = [];
  for (const migration of sorted) {
    const hash = checksum(migration.sql);
    const previous = applied.get(migration.id);
    if (previous !== undefined) {
      if (previous !== hash) {
        throw new Error(
          `La migración ${migration.id} ya fue aplicada con otro contenido; crea una migración nueva en lugar de editarla`,
        );
      }
      continue;
    }
    await db.transaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.query('INSERT INTO schema_migrations (migration_id, checksum) VALUES ($1, $2)', [
        migration.id,
        hash,
      ]);
    });
    executed.push(migration.id);
  }
  return executed;
};

/** Carga los archivos `.sql` de un directorio como migraciones ordenadas por nombre. */
export const loadMigrationsFromDir = async (directory: string): Promise<Migration[]> => {
  const files = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
  return Promise.all(
    files.map(async (file) => ({
      id: file.replace(/\.sql$/, ''),
      sql: await readFile(join(directory, file), 'utf8'),
    })),
  );
};
