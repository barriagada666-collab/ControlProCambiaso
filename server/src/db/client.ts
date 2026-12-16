import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type AppDb = NodePgDatabase<typeof schema>;

export const createPool = (connectionString: string): Pool =>
  new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

export const createDb = (pool: Pool): AppDb => drizzle(pool, { schema });
