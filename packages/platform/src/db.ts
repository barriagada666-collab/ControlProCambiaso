import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

/**
 * Abstracción mínima sobre PostgreSQL.
 * - Producción: `pg` Pool contra PostgreSQL real.
 * - Desarrollo y pruebas: PGlite (PostgreSQL compilado a WASM), sin servidor externo.
 */
export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Db {
  readonly kind: 'pglite' | 'postgres';
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  /** Ejecuta `work` dentro de una transacción; las llamadas anidadas se unen a ella. */
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface CreateDbOptions {
  /** Cadena de conexión PostgreSQL (producción). Tiene prioridad sobre `dataDir`. */
  url?: string;
  /** Directorio persistente para PGlite en desarrollo local. */
  dataDir?: string;
}

type PgliteQueryable = {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
};

const fromPglite = (client: PgliteQueryable): Db => {
  const db: Db = {
    kind: 'pglite',
    async query<T extends QueryResultRow>(sql: string, params?: readonly unknown[]) {
      const result = await client.query<T>(sql, params ? [...params] : undefined);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    async exec(sql: string) {
      await client.exec(sql);
    },
    async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
      const pglite = client as unknown as {
        transaction<R>(callback: (tx: PgliteQueryable) => Promise<R>): Promise<R>;
      };
      return pglite.transaction(async (tx) => work(fromPglite(tx)));
    },
    async close() {
      await (client as unknown as { close(): Promise<void> }).close();
    },
  };
  return db;
};

const fromPg = (client: Pool | PoolClient): Db => ({
  kind: 'postgres',
  async query<T extends QueryResultRow>(sql: string, params?: readonly unknown[]) {
    const result = await client.query<T>(sql, params ? [...params] : undefined);
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
  },
  async exec(sql: string) {
    await client.query(sql);
  },
  async transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    if (!(client instanceof Pool)) return work(fromPg(client));
    const connection = await client.connect();
    try {
      await connection.query('BEGIN');
      const result = await work(fromPg(connection));
      await connection.query('COMMIT');
      return result;
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
    }
  },
  async close() {
    if (client instanceof Pool) await client.end();
  },
});

export const createDb = async (options: CreateDbOptions = {}): Promise<Db> => {
  if (options.url) {
    const pool = new Pool({
      connectionString: options.url,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 30_000,
      query_timeout: 30_000,
      options: '-c timezone=UTC',
    });
    const db = fromPg(pool);
    await db.query('SELECT 1');
    return db;
  }
  const client = options.dataDir ? new PGlite(options.dataDir) : new PGlite();
  const db = fromPglite(client as unknown as PgliteQueryable);
  await db.query('SELECT 1');
  await db.exec("SET TIME ZONE 'UTC'");
  return db;
};
