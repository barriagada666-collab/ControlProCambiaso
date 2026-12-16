import { z } from 'zod';

const INSECURE_DEFAULT_SECRETS = new Set([
  'dev-only-secret-change-me-123456',
  'cambia-este-secreto-de-al-menos-32-caracteres',
]);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_URL: z.string().min(1).default('postgres://controlpro:controlpro@localhost:5432/controlpro'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_TIMEZONE: z.string().min(1).default('America/Santiago'),
  /** Habilita explícitamente /api/auth/dev-login (por defecto solo fuera de producción). */
  AUTH_ALLOW_DEV_LOGIN: z.enum(['true', 'false']).optional(),
  /** Secreto HS256 para desarrollo/pruebas (en producción usa Keycloak + JWKS). */
  AUTH_SECRET: z.string().min(16).optional(),
  /** Secreto maestro para cifrar API Keys de integraciones IA (usa AUTH_SECRET si se omite). */
  AI_ENCRYPTION_SECRET: z.string().min(16).optional(),
  /** URL JWKS de Keycloak, p. ej. http://keycloak:8080/realms/controlpro/protocol/openid-connect/certs */
  AUTH_JWKS_URL: z.string().url().optional(),
  AUTH_ISSUER: z.string().optional(),
  AUTH_AUDIENCE: z.string().optional(),
}).superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production') {
    if (!env.AUTH_JWKS_URL && !env.AUTH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_JWKS_URL'],
        message: 'En producción debes configurar AUTH_JWKS_URL o un AUTH_SECRET seguro.',
      });
    }
    if (env.AUTH_SECRET && (env.AUTH_SECRET.length < 32 || INSECURE_DEFAULT_SECRETS.has(env.AUTH_SECRET))) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_SECRET'],
        message: 'En producción AUTH_SECRET debe tener al menos 32 caracteres y no usar el valor de ejemplo.',
      });
    }
  }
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
