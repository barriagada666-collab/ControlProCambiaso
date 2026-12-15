import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ROLE_PERMISSIONS,
  buildServer,
  loadMigrationsFromDir,
  type AuditEvent,
  type Db,
  type Role,
  type ServiceConfig,
} from '@controlpro/platform';
import { TEST_INTERNAL_TOKEN, TEST_JWT_SECRET, createTestDb } from '@controlpro/platform/testing';
import { ensureBootstrapAdmin } from '../src/bootstrap.js';
import { registerIdentityRoutes, type SessionResponse } from '../src/routes.js';

const ADMIN_PASSWORD = 'AdminSeguro123';
const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
let adminId = '';
let supervisorId = '';
const auditEvents: AuditEvent[] = [];

const config: ServiceConfig = {
  name: 'identity',
  env: 'test',
  host: '127.0.0.1',
  port: 0,
  jwtSecret: TEST_JWT_SECRET,
  jwtIssuer: 'controlpro-identity',
  jwtExpiresIn: '1h',
  internalToken: TEST_INTERNAL_TOKEN,
  corsOrigin: '*',
  serviceUrls: {},
  logLevel: 'silent',
};

/** Simula las cabeceras que el API Gateway inyecta tras validar el JWT. */
const headersFor = (
  role: Role,
  id: string = randomUUID(),
  permissions: readonly string[] = ROLE_PERMISSIONS[role],
): Record<string, string> => ({
  ...INTERNAL,
  'x-user-id': id,
  'x-user-role': role,
  'x-user-permissions': permissions.join(','),
  'x-user-departments': '',
});

const login = (username: string, password: string) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: INTERNAL,
    payload: { username, password },
  });

beforeAll(async () => {
  process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  await ensureBootstrapAdmin(db);
  await ensureBootstrapAdmin(db);
  app = await buildServer({
    name: 'identity',
    version: '1.0.0-test',
    config,
    db,
    audit: {
      record: async (event) => {
        auditEvents.push(event);
      },
    },
    internal: true,
  });
  await registerIdentityRoutes(app);
});

afterAll(async () => {
  await app.close();
  await db.close();
  delete process.env.ADMIN_PASSWORD;
});

describe('Identity Service', () => {
  it('crea el administrador inicial una sola vez', async () => {
    const result = await db.query<{ count: string; role_code: string }>(
      'SELECT count(*)::text AS count, min(role_code) AS role_code FROM users',
    );
    expect(result.rows[0]?.count).toBe('1');
    expect(result.rows[0]?.role_code).toBe('ADMIN');
  });

  it('rechaza credenciales inválidas y usuarios inexistentes', async () => {
    expect((await login('admin', 'ContraseñaMala123')).statusCode).toBe(401);
    expect((await login('no.existe', 'ContraseñaMala123')).statusCode).toBe(401);
  });

  it('inicia sesión y emite tokens con permisos del perfil', async () => {
    const response = await login('admin', ADMIN_PASSWORD);
    expect(response.statusCode).toBe(200);
    const session = response.json<SessionResponse>();
    expect(session.tokenType).toBe('Bearer');
    expect(session.accessToken.split('.')).toHaveLength(3);
    expect(session.refreshToken.length).toBeGreaterThan(20);
    expect(session.permissions).toContain('users:manage');
    expect(session.user.role).toBe('ADMIN');
    expect(session.user.departmentIds).toEqual([]);
    adminId = session.user.id;
  });

  it('rota el refresh token e invalida el anterior', async () => {
    const first = (await login('admin', ADMIN_PASSWORD)).json<SessionResponse>();
    const refreshed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: INTERNAL,
      payload: { refreshToken: first.refreshToken },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json<SessionResponse>().refreshToken).not.toBe(first.refreshToken);
    const reused = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: INTERNAL,
      payload: { refreshToken: first.refreshToken },
    });
    expect(reused.statusCode).toBe(401);
  });

  it('expone la identidad actual', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: headersFor('ADMIN', adminId),
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ user: { username: string }; permissions: string[] }>();
    expect(body.user.username).toBe('admin');
    expect(body.permissions).toContain('users:manage');
  });

  it('aplica RBAC en el backend y no deja pasar a un actor de servicio en rutas públicas', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/users', headers: INTERNAL })).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/users', headers: headersFor('VIEWER') }))
        .statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/users', headers: headersFor('ADMIN', adminId) }))
        .statusCode,
    ).toBe(200);
  });

  it('exige el token interno del gateway', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: ADMIN_PASSWORD },
    });
    expect(response.statusCode).toBe(401);
  });

  it('crea usuarios, valida duplicados y datos inválidos', async () => {
    const payload = {
      username: 'supervisor.uno',
      email: 'supervisor.uno@example.com',
      fullName: 'Supervisor Uno',
      password: 'Supervisor123',
      role: 'SUPERVISOR',
      departmentIds: [],
    };
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: headersFor('ADMIN', adminId),
      payload,
    });
    expect(created.statusCode).toBe(201);
    supervisorId = created.json<{ id: string }>().id;

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: headersFor('ADMIN', adminId),
      payload,
    });
    expect(duplicate.statusCode).toBe(409);

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: headersFor('ADMIN', adminId),
      payload: { ...payload, username: 'otro.usuario', email: 'no-es-correo' },
    });
    expect(invalid.statusCode).toBe(400);

    const weakPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: headersFor('ADMIN', adminId),
      payload: { ...payload, username: 'otro.usuario', password: 'corta' },
    });
    expect(weakPassword.statusCode).toBe(400);
    expect(auditEvents.some((event) => event.action === 'USER_CREATE')).toBe(true);
  });

  it('permite cambiar la contraseña propia y revoca la anterior', async () => {
    expect((await login('supervisor.uno', 'Supervisor123')).statusCode).toBe(200);
    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/change-password',
      headers: headersFor('SUPERVISOR', supervisorId),
      payload: { currentPassword: 'Supervisor123', newPassword: 'Supervisor456' },
    });
    expect(changed.statusCode).toBe(200);
    expect((await login('supervisor.uno', 'Supervisor123')).statusCode).toBe(401);
    expect((await login('supervisor.uno', 'Supervisor456')).statusCode).toBe(200);
  });

  it('bloquea la cuenta tras cinco intentos fallidos', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: headersFor('ADMIN', adminId),
      payload: {
        username: 'visualizador.uno',
        email: 'visualizador.uno@example.com',
        fullName: 'Visualizador Uno',
        password: 'Visualizador123',
        role: 'VIEWER',
        departmentIds: [],
      },
    });
    expect(created.statusCode).toBe(201);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect((await login('visualizador.uno', 'Incorrecta123')).statusCode).toBe(401);
    }
    expect((await login('visualizador.uno', 'Incorrecta123')).statusCode).toBe(423);
    expect((await login('visualizador.uno', 'Visualizador123')).statusCode).toBe(423);
  });

  it('actualiza usuarios y deja rastro en la auditoría de la base', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/v1/users/${supervisorId}`,
      headers: headersFor('ADMIN', adminId),
      payload: {
        email: 'supervisor.dos@example.com',
        fullName: 'Supervisor Actualizado',
        role: 'SUPERVISOR',
        active: true,
        departmentIds: [],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<{ fullName: string }>().fullName).toBe('Supervisor Actualizado');
    const outbox = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM audit_outbox');
    expect(Number(outbox.rows[0]?.count)).toBeGreaterThan(0);
  });

  it('administra permisos por perfil sin degradar a ADMIN', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/roles', headers: headersFor('ADMIN', adminId) }))
        .statusCode,
    ).toBe(200);

    const reduced = await app.inject({
      method: 'PUT',
      url: '/api/v1/roles/VIEWER/permissions',
      headers: headersFor('ADMIN', adminId),
      payload: { permissions: ['auth:read', 'workers:read'] },
    });
    expect(reduced.statusCode).toBe(200);
    expect(reduced.json<{ permissions: string[] }>().permissions).toHaveLength(2);

    const restored = await app.inject({
      method: 'PUT',
      url: '/api/v1/roles/VIEWER/permissions',
      headers: headersFor('ADMIN', adminId),
      payload: { permissions: [...ROLE_PERMISSIONS.VIEWER] },
    });
    expect(restored.statusCode).toBe(200);

    const degradeAdmin = await app.inject({
      method: 'PUT',
      url: '/api/v1/roles/ADMIN/permissions',
      headers: headersFor('ADMIN', adminId),
      payload: { permissions: ['auth:read'] },
    });
    expect(degradeAdmin.statusCode).toBe(400);

    const unknownRole = await app.inject({
      method: 'PUT',
      url: '/api/v1/roles/OWNER/permissions',
      headers: headersFor('ADMIN', adminId),
      payload: { permissions: ['auth:read'] },
    });
    expect(unknownRole.statusCode).toBe(400);
  });

  it('protege al último administrador activo', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: headersFor('ADMIN', adminId),
      payload: {
        username: 'admin.dos',
        email: 'admin.dos@example.com',
        fullName: 'Administrador Dos',
        password: 'AdminDos12345',
        role: 'ADMIN',
        departmentIds: [],
      },
    });
    expect(created.statusCode).toBe(201);
    const adminTwo = created.json<{ id: string }>().id;

    const deactivateFirst = await app.inject({
      method: 'DELETE',
      url: `/api/v1/users/${adminId}`,
      headers: headersFor('ADMIN', adminTwo),
    });
    expect(deactivateFirst.statusCode).toBe(200);

    const deactivateSelf = await app.inject({
      method: 'DELETE',
      url: `/api/v1/users/${adminTwo}`,
      headers: headersFor('ADMIN', adminTwo),
    });
    expect(deactivateSelf.statusCode).toBe(400);

    const deactivateLast = await app.inject({
      method: 'DELETE',
      url: `/api/v1/users/${adminTwo}`,
      headers: headersFor('ADMIN', adminId),
    });
    expect(deactivateLast.statusCode).toBe(400);
  });

  it('expone identidad mínima a otros servicios por la API interna', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/internal/users/${supervisorId}`,
      headers: INTERNAL,
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ role: string; active: boolean }>();
    expect(body.role).toBe('SUPERVISOR');
    expect(body.active).toBe(true);
    expect(
      (await app.inject({ method: 'GET', url: `/internal/users/${supervisorId}` })).statusCode,
    ).toBe(401);
  });
});
