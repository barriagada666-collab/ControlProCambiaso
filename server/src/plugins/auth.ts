import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SignJWT, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { AppConfig } from '../config';
import { forbidden, unauthorized } from './errors';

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

const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value);

const extractRole = (payload: Record<string, unknown>): Role => {
  const realmAccess = payload.realm_access;
  const realmRoles = typeof realmAccess === 'object' && realmAccess !== null
    ? (realmAccess as { roles?: unknown }).roles
    : undefined;
  const candidates = [
    ...(Array.isArray(realmRoles) ? realmRoles : []),
    ...(Array.isArray(payload.roles) ? payload.roles : []),
    payload.role,
  ];
  return candidates.find(isRole) ?? 'VIEWER';
};

export const registerAuth = async (app: FastifyInstance, config: AppConfig): Promise<void> => {
  let key: JWTVerifyGetKey | Uint8Array | null = null;
  if (config.AUTH_JWKS_URL) {
    key = createRemoteJWKSet(new URL(config.AUTH_JWKS_URL));
  } else if (config.AUTH_SECRET) {
    key = new TextEncoder().encode(config.AUTH_SECRET);
  }

  const verifyToken = async (token: string): Promise<AuthUser> => {
    if (!key) throw unauthorized('La autenticación no está configurada.');
    const { payload } = await jwtVerify(token, key, {
      issuer: config.AUTH_ISSUER,
      audience: config.AUTH_AUDIENCE,
    });
    const id = typeof payload.sub === 'string' ? payload.sub : '';
    if (!id) throw unauthorized('Token sin sujeto.');
    return {
      id,
      username: typeof payload.preferred_username === 'string' ? payload.preferred_username : id,
      role: extractRole(payload as Record<string, unknown>),
    };
  };

  app.decorateRequest('user', undefined);

  app.addHook('onRequest', async (request: FastifyRequest) => {
    if (!request.url.startsWith('/api/') || request.url.startsWith('/api/auth/dev-login')) return;
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    try {
      request.user = await verifyToken(header.slice('Bearer '.length));
    } catch {
      throw unauthorized('Token inválido o expirado.');
    }
  });

  // Login de desarrollo: solo si hay secreto y no es producción.
  app.post('/api/auth/dev-login', async request => {
    if (config.NODE_ENV === 'production' || !config.AUTH_SECRET || !key) {
      throw forbidden('El login de desarrollo está deshabilitado.');
    }
    const body = (request.body ?? {}) as { role?: unknown; username?: unknown };
    const role: Role = isRole(body.role) ? body.role : 'VIEWER';
    const username = typeof body.username === 'string' && body.username.trim()
      ? body.username.trim()
      : role.toLowerCase();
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
