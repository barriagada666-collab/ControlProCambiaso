import { loadConfig } from './config.js';
import { createDb, createPool } from './db/client.js';
import { buildApp } from './app.js';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const db = createDb(pool);

const app = await buildApp({ db, config, logger: true });

let shuttingDown = false;
const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'Cerrando servidor…');
  try {
    await app.close();
  } finally {
    await pool.end();
  }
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
