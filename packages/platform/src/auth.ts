import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PrincipalRole } from './rbac.js';

/** Identidad autenticada que viaja del gateway a los servicios. */
export interface AuthUser {
  id: string;
  username: string;
  role: PrincipalRole;
  permissions: string[];
  departmentIds: string[];
}

export interface AccessTokenClaims {
  sub: string;
  username: string;
  role: Exclude<PrincipalRole, 'SERVICE'>;
  permissions: string[];
  departmentIds: string[];
}

const tokenPayload = z.object({
  sub: z.string().min(1),
  username: z.string().min(1),
  role: z.enum(['ADMIN', 'SUPERVISOR', 'VIEWER']),
  permissions: z.array(z.string()),
  departmentIds: z.array(z.string()).default([]),
});

const key = (secret: string): Uint8Array => new TextEncoder().encode(secret);

export interface SignTokenOptions {
  expiresIn?: string;
  issuer?: string;
  audience?: string;
}

export const signAccessToken = async (
  claims: AccessTokenClaims,
  secret: string,
  options: SignTokenOptions = {},
): Promise<string> =>
  new SignJWT({
    username: claims.username,
    role: claims.role,
    permissions: claims.permissions,
    departmentIds: claims.departmentIds,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(options.issuer ?? 'controlpro-identity')
    .setAudience(options.audience ?? 'controlpro')
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '8h')
    .sign(key(secret));

export const verifyAccessToken = async (
  token: string,
  secret: string,
  options: { issuer?: string; audience?: string } = {},
): Promise<AccessTokenClaims> => {
  const { payload } = await jwtVerify(token, key(secret), {
    issuer: options.issuer ?? 'controlpro-identity',
    audience: options.audience ?? 'controlpro',
  });
  const parsed = tokenPayload.parse(payload);
  return {
    sub: parsed.sub,
    username: parsed.username,
    role: parsed.role,
    permissions: parsed.permissions,
    departmentIds: parsed.departmentIds,
  };
};
