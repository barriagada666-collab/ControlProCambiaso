import { loadConfig } from './config';
import { createDb, createPool } from './db/client';
import { buildApp } from './app';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const db = createDb(pool);

const app = await buildApp({ db, config, logger: true });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando servidor…');
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (error) {
  app.log.error(error);
  await pool.end();
  process.exit(1);
}
