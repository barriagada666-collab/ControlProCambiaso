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
import { registerWorkersRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
let departmentId = '';
let otherDepartmentId = '';
let positionId = '';
let shiftId = '';
let scheduleId = '';
let workerId = '';
const auditEvents: AuditEvent[] = [];

const config: ServiceConfig = {
  name: 'workers',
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

const as = (
  role: Role,
  options: { id?: string; departments?: string[]; permissions?: readonly string[] } = {},
): Record<string, string> => ({
  ...INTERNAL,
  'x-user-id': options.id ?? randomUUID(),
  'x-user-role': role,
  'x-user-permissions': (options.permissions ?? ROLE_PERMISSIONS[role]).join(','),
  'x-user-departments': (options.departments ?? []).join(','),
});

const post = (url: string, payload: unknown, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> });

const put = (url: string, payload: unknown, headers: Record<string, string>) =>
  app.inject({ method: 'PUT', url, headers, payload: payload as Record<string, unknown> });

const get = (url: string, headers: Record<string, string>) =>
  app.inject({ method: 'GET', url, headers });

const workerPayload = (overrides: Record<string, unknown> = {}) => ({
  rut: '12.345.678-5',
  firstName: 'Ana',
  lastName: 'Pérez',
  secondLastName: 'Soto',
  email: 'ana.perez@example.com',
  phone: '+56 9 1111 2222',
  birthDate: '1990-05-10',
  hireDate: '2024-03-01',
  departmentId,
  positionId,
  contractType: 'INDEFINIDO',
  laborStatus: 'ACTIVO',
  observations: 'Trabajadora de prueba',
  ...overrides,
});

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'workers',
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
  await registerWorkersRoutes(app);

  const admin = as('ADMIN');
  const department = await post('/api/v1/departments', { code: 'ENF', name: 'Enfermería' }, admin);
  departmentId = department.json().id;
  const other = await post('/api/v1/departments', { code: 'ADM', name: 'Administración' }, admin);
  otherDepartmentId = other.json().id;
  const position = await post('/api/v1/positions', { code: 'ENF', name: 'Enfermera' }, admin);
  positionId = position.json().id;
  const shift = await post(
    '/api/v1/shifts',
    { name: 'Mañana', startTime: '08:00', endTime: '17:00' },
    admin,
  );
  shiftId = shift.json().id;
  const schedule = await post(
    '/api/v1/schedules',
    { name: 'Lunes a viernes', shiftId, weekdays: [1, 2, 3, 4, 5] },
    admin,
  );
  scheduleId = schedule.json().id;
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('catálogos de organización', () => {
  it('crea y lista departamentos con paginación', async () => {
    const response = await get('/api/v1/departments?search=Enfermería', as('ADMIN'));
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.pagination.total).toBe(1);
    expect(body.data[0]).toMatchObject({ code: 'ENF', name: 'Enfermería', active: true });
  });

  it('rechaza códigos duplicados con 409', async () => {
    const response = await post('/api/v1/departments', { code: 'ENF', name: 'Otra' }, as('ADMIN'));
    expect(response.statusCode).toBe(409);
  });

  it('valida el cuerpo con zod', async () => {
    const response = await post('/api/v1/departments', { code: '!' }, as('ADMIN'));
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('solo ADMIN puede administrar catálogos', async () => {
    const response = await post(
      '/api/v1/departments',
      { code: 'PROH', name: 'Prohibido' },
      as('SUPERVISOR'),
    );
    expect(response.statusCode).toBe(403);
  });

  it('desactiva un catálogo sin eliminarlo', async () => {
    const created = await post('/api/v1/positions', { code: 'TMP', name: 'Temporal' }, as('ADMIN'));
    const id = created.json().id;
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/positions/${id}`,
      headers: as('ADMIN'),
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().active).toBe(false);
    const fetched = await get(`/api/v1/positions?active=false`, as('ADMIN'));
    expect(fetched.json().data.some((row: { id: string }) => row.id === id)).toBe(true);
  });

  it('rechaza un departamento inexistente al crear un área', async () => {
    const response = await post(
      '/api/v1/areas',
      { departmentId: randomUUID(), code: 'X1', name: 'Área X' },
      as('ADMIN'),
    );
    expect(response.statusCode).toBe(409);
  });
});

describe('trabajadores', () => {
  it('crea un trabajador con RUT normalizado y nombre completo', async () => {
    const response = await post('/api/v1/workers', workerPayload({ scheduleId }), as('ADMIN'));
    expect(response.statusCode).toBe(201);
    const worker = response.json();
    workerId = worker.id;
    expect(worker).toMatchObject({
      rut: '12345678-5',
      fullName: 'Ana Pérez Soto',
      departmentName: 'Enfermería',
      positionName: 'Enfermera',
      active: true,
      version: 1,
    });
    expect(worker.email).toBe('ana.perez@example.com');
  });

  it('rechaza un RUT con dígito verificador inválido', async () => {
    const response = await post(
      '/api/v1/workers',
      workerPayload({ rut: '12.345.678-9', firstName: 'Otro' }),
      as('ADMIN'),
    );
    expect(response.statusCode).toBe(400);
  });

  it('rechaza un RUT duplicado aunque venga con otro formato', async () => {
    const response = await post(
      '/api/v1/workers',
      workerPayload({ rut: '12345678-5', firstName: 'Duplicada' }),
      as('ADMIN'),
    );
    expect(response.statusCode).toBe(409);
  });

  it('rechaza un área que no pertenece al departamento', async () => {
    const area = await post(
      '/api/v1/areas',
      { departmentId: otherDepartmentId, code: 'OTR', name: 'Área ajena' },
      as('ADMIN'),
    );
    const response = await post(
      '/api/v1/workers',
      workerPayload({ rut: '11.111.111-1', areaId: area.json().id }),
      as('ADMIN'),
    );
    expect(response.statusCode).toBe(400);
  });

  it('un supervisor solo ve trabajadores de sus departamentos', async () => {
    const scoped = await get('/api/v1/workers', as('SUPERVISOR', { departments: [departmentId] }));
    expect(scoped.statusCode).toBe(200);
    expect(scoped.json().pagination.total).toBe(1);

    const outside = await get(
      '/api/v1/workers',
      as('SUPERVISOR', { departments: [otherDepartmentId] }),
    );
    expect(outside.json().pagination.total).toBe(0);

    const detail = await get(`/api/v1/workers/${workerId}`, as('SUPERVISOR', { departments: [] }));
    expect(detail.statusCode).toBe(403);
  });

  it('un supervisor no puede crear ni modificar trabajadores', async () => {
    const response = await post(
      '/api/v1/workers',
      workerPayload({ rut: '22.222.222-2' }),
      as('SUPERVISOR', { departments: [departmentId] }),
    );
    expect(response.statusCode).toBe(403);
  });

  it('un visualizador puede consultar pero no crear', async () => {
    expect((await get('/api/v1/workers', as('VIEWER'))).statusCode).toBe(200);
    const response = await post(
      '/api/v1/workers',
      workerPayload({ rut: '22.222.222-2' }),
      as('VIEWER'),
    );
    expect(response.statusCode).toBe(403);
  });

  it('actualiza versionando y guardando historial', async () => {
    const payload = workerPayload({ scheduleId, observations: 'Actualizada' });
    const response = await put(`/api/v1/workers/${workerId}`, payload, as('ADMIN'));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ version: 2, observations: 'Actualizada' });

    const history = await get(`/api/v1/workers/${workerId}/history`, as('ADMIN'));
    expect(history.statusCode).toBe(200);
    const entries = history.json().data;
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(entries[0].operation).toBe('UPDATE');
    expect(entries[0].afterData.version).toBe(2);
  });

  it('no elimina físicamente: da de baja y reactiva', async () => {
    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/v1/workers/${workerId}`,
      headers: as('ADMIN'),
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toMatchObject({ active: false, laborStatus: 'INACTIVO' });

    const reactivated = await post(`/api/v1/workers/${workerId}/reactivate`, {}, as('ADMIN'));
    expect(reactivated.statusCode).toBe(200);
    expect(reactivated.json()).toMatchObject({ active: true, laborStatus: 'ACTIVO' });
  });

  it('la base impide el DELETE físico de trabajadores', async () => {
    await expect(db.query('DELETE FROM workers WHERE id = $1', [workerId])).rejects.toThrow(
      /no se eliminan físicamente/,
    );
  });

  it('registra auditoría local en el outbox', async () => {
    const result = await db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_outbox WHERE table_name = 'workers'`,
    );
    expect(Number(result.rows[0]?.count)).toBeGreaterThan(0);
    expect(auditEvents.some((event) => event.action === 'WORKER_CREATE')).toBe(true);
  });

  it('expone endpoints internos para otros servicios', async () => {
    const byId = await get(`/internal/workers/${workerId}`, INTERNAL);
    expect(byId.statusCode).toBe(200);
    expect(byId.json().rut).toBe('12345678-5');

    const byRut = await get('/internal/workers/by-rut/12.345.678-5', INTERNAL);
    expect(byRut.statusCode).toBe(200);
    expect(byRut.json().id).toBe(workerId);

    const missing = await get(`/internal/workers/${randomUUID()}`, INTERNAL);
    expect(missing.statusCode).toBe(404);
  });

  it('protege los endpoints internos con token interno', async () => {
    const response = await get(`/internal/workers/${workerId}`, {});
    expect(response.statusCode).toBe(401);
  });
});
