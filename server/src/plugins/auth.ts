import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SignJWT, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { AppConfig } from '../config';
import { forbidden, tooManyRequests, unauthorized } from './errors';

export const ROLES = ['ADMIN', 'SUPERVISOR', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

const devLoginSchema = z.object({
  role: z.enum(ROLES).default('VIEWER'),
  username: z.string().trim().min(1).max(80).optional(),
}).strict();

const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value);

const extractRole = (payload: Record<string, unknown>): Role => {
  const realmAccess = payload.realm_access;
  const realmRoles = typeof realmAccess === 'object' && realmAccess !== null
    ? (realmAccess as { roles?: unknown }).roles
    : undefined;
  const candidates = new Set(
    [
      ...(Array.isArray(realmRoles) ? realmRoles : []),
      ...(Array.isArray(payload.roles) ? payload.roles : []),
      payload.role,
    ].filter(isRole)
  );
  // Prioriza el privilegio más alto cuando el token trae múltiples roles (ADMIN > SUPERVISOR > VIEWER).
  return ROLES.find(role => candidates.has(role)) ?? 'VIEWER';
};

const requestPathname = (rawUrl: string): string => {
  const qIndex = rawUrl.indexOf('?');
  return qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex);
};

export const registerAuth = async (app: FastifyInstance, config: AppConfig): Promise<void> => {
  let key: JWTVerifyGetKey | Uint8Array | null = null;
  if (config.AUTH_JWKS_URL) {
    key = createRemoteJWKSet(new URL(config.AUTH_JWKS_URL));
  } else if (config.AUTH_SECRET) {
    key = new TextEncoder().encode(config.AUTH_SECRET);
  }

  const allowDevLogin = config.AUTH_ALLOW_DEV_LOGIN
    ? config.AUTH_ALLOW_DEV_LOGIN === 'true'
    : config.NODE_ENV !== 'production';

  // Rate limit simple en memoria para dev-login (60 peticiones/min por IP).
  const loginHits = new Map<string, { count: number; resetAt: number }>();

  const verifyToken = async (token: string): Promise<AuthUser> => {
    if (!key) throw unauthorized('La autenticación no está configurada.');
    const { payload } = await jwtVerify(token, key, {
      issuer: config.AUTH_ISSUER,
      audience: config.AUTH_AUDIENCE,
    });
    const id = typeof payload.sub === 'string' ? payload.sub : '';
    if (!id) throw unauthorized('Token sin sujeto.');
    const rawName = typeof payload.preferred_username === 'string' && payload.preferred_username.trim()
      ? payload.preferred_username.trim()
      : id;
    return {
      id,
      username: rawName.slice(0, 80),
      role: extractRole(payload as Record<string, unknown>),
    };
  };

  app.decorateRequest('user', undefined);

  app.addHook('onRequest', async (request: FastifyRequest) => {
    const path = requestPathname(request.url);
    if (!path.startsWith('/api/') || path === '/api/auth/dev-login') return;
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    try {
      request.user = await verifyToken(header.slice('Bearer '.length).trim());
    } catch {
      throw unauthorized('Token inválido o expirado.');
    }
  });

  // Login de desarrollo: solo si está habilitado, hay secreto HS256 y no se usa JWKS externo.
  app.post('/api/auth/dev-login', async request => {
    if (!allowDevLogin || !config.AUTH_SECRET || config.AUTH_JWKS_URL) {
      throw forbidden('El login de desarrollo está deshabilitado.');
    }

    const now = Date.now();
    if (loginHits.size > 500) loginHits.clear();
    const ip = request.ip || 'unknown';
    const entry = loginHits.get(ip);
    if (!entry || entry.resetAt <= now) {
      loginHits.set(ip, { count: 1, resetAt: now + 60_000 });
    } else {
      entry.count++;
      if (entry.count > 60) throw tooManyRequests();
    }

    const body = devLoginSchema.parse(request.body ?? {});
    const role: Role = body.role;
    const username = (body.username || role.toLowerCase()).slice(0, 80);
    const token = await new SignJWT({ roles: [role], preferred_username: username })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(`dev-${username}`)
      .setIssuedAt()
      .setExpirationTime('12h')
      .sign(new TextEncoder().encode(config.AUTH_SECRET));
    return { token, user: { id: `dev-${username}`, username, role } };
  });
};

export const requireRole = (...roles: Role[]) =>
  async (request: FastifyRequest): Promise<void> => {
    if (!request.user) throw unauthorized();
    if (!roles.includes(request.user.role)) throw forbidden();
  };
