/** Configuración común de los servicios, tomada de variables de entorno. */

export const DEFAULT_PORTS: Record<string, number> = {
  gateway: 4000,
  identity: 4001,
  workers: 4002,
  attendance: 4003,
  absences: 4004,
  calendar: 4005,
  imports: 4006,
  reports: 4007,
  audit: 4008,
};

const DEV_JWT_SECRET = 'controlpro-dev-jwt-secret-no-usar-en-produccion';
const DEV_INTERNAL_TOKEN = 'controlpro-dev-internal-token-no-usar-en-produccion';

const env = (name: string): string | undefined => {
  const value = process.env[name];
  return value && value.trim() !== '' ? value : undefined;
};

export interface ServiceConfig {
  name: string;
  env: 'development' | 'test' | 'production';
  host: string;
  port: number;
  databaseUrl?: string;
  dataDir?: string;
  jwtSecret: string;
  jwtIssuer: string;
  jwtExpiresIn: string;
  internalToken: string;
  corsOrigin: string;
  auditUrl?: string;
  serviceUrls: Record<string, string>;
  logLevel: string;
}

const serviceUrl = (name: string): string => {
  const upper = name.toUpperCase();
  return env(`${upper}_URL`) ?? `http://127.0.0.1:${DEFAULT_PORTS[name] ?? 0}`;
};

export const loadConfig = (name: string, defaultPort: number): ServiceConfig => {
  const nodeEnv = env('NODE_ENV') ?? 'development';
  const isProduction = nodeEnv === 'production';
  if (isProduction && (!env('JWT_SECRET') || !env('INTERNAL_TOKEN'))) {
    throw new Error('JWT_SECRET e INTERNAL_TOKEN son obligatorios en producción');
  }
  const services = Object.keys(DEFAULT_PORTS).filter((service) => service !== name);
  const serviceUrls: Record<string, string> = {};
  for (const service of services) serviceUrls[service] = serviceUrl(service);
  return {
    name,
    env: nodeEnv === 'production' ? 'production' : nodeEnv === 'test' ? 'test' : 'development',
    host: env('HOST') ?? '127.0.0.1',
    port: Number(env('PORT') ?? defaultPort),
    databaseUrl: env('DATABASE_URL'),
    dataDir: env('DB_DATA_DIR') ?? (isProduction ? undefined : `services/${name}/data`),
    jwtSecret: env('JWT_SECRET') ?? DEV_JWT_SECRET,
    jwtIssuer: env('JWT_ISSUER') ?? 'controlpro-identity',
    jwtExpiresIn: env('JWT_EXPIRES_IN') ?? '8h',
    internalToken: env('INTERNAL_TOKEN') ?? DEV_INTERNAL_TOKEN,
    corsOrigin: env('CORS_ORIGIN') ?? '*',
    auditUrl: env('AUDIT_URL') ?? serviceUrl('audit'),
    serviceUrls,
    logLevel: env('LOG_LEVEL') ?? 'info',
  };
};

export const getServiceUrl = (config: ServiceConfig, name: string): string =>
  config.serviceUrls[name] ?? `http://127.0.0.1:${DEFAULT_PORTS[name] ?? 0}`;
