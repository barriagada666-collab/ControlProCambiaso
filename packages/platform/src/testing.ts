import { randomUUID } from 'node:crypto';
import type { AuthUser } from './auth.js';
import { signAccessToken } from './auth.js';
import { createDb, type Db } from './db.js';
import { runMigrations, type Migration } from './migrations.js';
import { PERMISSIONS, ROLE_PERMISSIONS, type Role } from './rbac.js';

export const TEST_JWT_SECRET = 'test-jwt-secret-con-mas-de-32-caracteres';
export const TEST_INTERNAL_TOKEN = 'test-internal-token';

/** Base PostgreSQL en memoria (PGlite) con las migraciones del servicio aplicadas. */
export const createTestDb = async (migrations: readonly Migration[] = []): Promise<Db> => {
  const db = await createDb();
  if (migrations.length > 0) await runMigrations(db, migrations);
  return db;
};

export const testUser = (overrides: Partial<AuthUser> = {}): AuthUser => {
  const role: Role = (overrides.role as Role | undefined) ?? 'ADMIN';
  return {
    id: randomUUID(),
    username: `usuario.${role.toLowerCase()}`,
    role,
    permissions: [...ROLE_PERMISSIONS[role]],
    departmentIds: [],
    ...overrides,
  };
};

export const signTestToken = (user: AuthUser = testUser(), secret = TEST_JWT_SECRET): Promise<string> =>
  signAccessToken(
    {
      sub: user.id,
      username: user.username,
      role: user.role === 'SERVICE' ? 'ADMIN' : user.role,
      permissions: user.permissions,
      departmentIds: user.departmentIds,
    },
    secret,
  );

export const allPermissions = [...PERMISSIONS];
