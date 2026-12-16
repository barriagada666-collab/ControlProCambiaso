import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_URL: z.string().min(1).default('postgres://controlpro:controlpro@localhost:5432/controlpro'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Secreto HS256 para desarrollo/pruebas (en producción usa Keycloak + JWKS). */
  AUTH_SECRET: z.string().min(16).optional(),
  /** URL JWKS de Keycloak, p. ej. http://keycloak:8080/realms/controlpro/protocol/openid-connect/certs */
  AUTH_JWKS_URL: z.string().url().optional(),
  AUTH_ISSUER: z.string().optional(),
  AUTH_AUDIENCE: z.string().optional(),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export const loadConfig = (source: NodeJS.ProcessEnv = process.env): AppConfig => {
  // Docker Compose define variables vacías cuando no se usan; se tratan como ausentes.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== '')
  );
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const details = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Configuración inválida: ${details}`);
  }
  return parsed.data;
};
