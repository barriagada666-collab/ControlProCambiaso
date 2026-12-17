import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export type AppDb = NodePgDatabase<typeof schema>;

export const createPool = (connectionString: string): Pool => {
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  // Evita que un error en un cliente inactivo derribe el proceso completo de Node.
  pool.on('error', error => {
    console.error('Error inesperado en cliente inactivo de PostgreSQL:', error);
  });

  return pool;
};

export const createDb = (pool: Pool): AppDb => drizzle(pool, { schema });
