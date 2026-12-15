import { loadConfig } from '@controlpro/platform';
import { buildGateway } from './server.js';

const config = loadConfig('gateway', 4000);
const app = await buildGateway(config);

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando API Gateway');
  await app.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
