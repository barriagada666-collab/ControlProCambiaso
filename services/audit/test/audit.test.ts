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
import { registerAuditRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
const auditEvents: AuditEvent[] = [];

const config: ServiceConfig = {
  name: 'audit',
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

const record = (payload: Record<string, unknown>, headers: Record<string, string> = INTERNAL) =>
  app.inject({ method: 'POST', url: '/internal/audit', headers, payload });

const get = (url: string, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'GET', url, headers });

const today = new Date().toISOString().slice(0, 10);

const event = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  service: 'attendance',
  module: 'attendance',
  action: 'ATTENDANCE_CREATE',
  entity: 'attendance_records',
  entityId: randomUUID(),
  userId: randomUUID(),
  username: 'admin',
  role: 'ADMIN',
  result: 'OK',
  after: { status: 'P' },
  ...overrides,
});

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'audit',
    version: '1.0.0-test',
    config,
    db,
    audit: {
      record: async (item) => {
        auditEvents.push(item);
      },
    },
    internal: true,
  });
  await registerAuditRoutes(app);
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('ingesta de auditoría', () => {
  it('registra un evento interno', async () => {
    const response = await record(event({ username: 'operador', reason: 'Registro manual' }));
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json().id).toBeTruthy();

    const detail = await get(`/api/v1/audit/events/${response.json().id}`);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().data.service).toBe('attendance');
    expect(detail.json().data.after).toEqual({ status: 'P' });
  });

  it('exige el token interno', async () => {
    const response = await record(event(), { 'x-internal-token': 'incorrecto' });
    expect(response.statusCode).toBe(401);
  });

  it('valida los campos obligatorios', async () => {
    const response = await record({ service: 'attendance', action: 'X' });
    expect(response.statusCode).toBe(400);
  });

  it('normaliza un actor que no es UUID', async () => {
    const created = await record(event({ userId: 'service', username: 'service', role: 'SERVICE' }));
    expect(created.statusCode).toBe(201);
    const detail = await get(`/api/v1/audit/events/${created.json().id}`);
    expect(detail.json().data.userId).toBeNull();
  });

  it('deduplica reintentos con la misma correlación', async () => {
    const payload = event({
      action: 'ATTENDANCE_UPDATE',
      correlationId: `retry-${randomUUID()}`,
    });
    const first = await record(payload);
    const second = await record(payload);
    expect(first.statusCode).toBe(201);
    expect(second.json().id).toBe(first.json().id);

    const list = await get(`/api/v1/audit/events?correlationId=${payload.correlationId}`);
    expect(list.json().pagination.total).toBe(1);
  });
});

describe('consulta y trazabilidad', () => {
  it('lista con filtros y paginación', async () => {
    await record(event({ service: 'workers', module: 'workers', action: 'WORKER_CREATE' }));
    await record(
      event({ service: 'workers', module: 'workers', action: 'WORKER_UPDATE', result: 'ERROR' }),
    );

    const page = await get('/api/v1/audit/events?service=workers&pageSize=1');
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json().pagination.total).toBe(2);
    expect(page.json().pagination.totalPages).toBe(2);
    expect(page.json().data).toHaveLength(1);
    expect(page.json().data[0].service).toBe('workers');
  });

  it('filtra por resultado y rango de fechas', async () => {
    const errors = await get('/api/v1/audit/events?service=workers&result=ERROR');
    expect(errors.json().pagination.total).toBe(1);
    expect(errors.json().data[0].result).toBe('ERROR');

    const inRange = await get(
      `/api/v1/audit/events?dateFrom=${today}&dateTo=${today}&service=workers`,
    );
    expect(inRange.json().pagination.total).toBe(2);

    const outOfRange = await get('/api/v1/audit/events?dateFrom=2000-01-01&dateTo=2000-01-02');
    expect(outOfRange.json().pagination.total).toBe(0);
  });

  it('busca por texto libre', async () => {
    await record(event({ service: 'imports', reason: 'Falla de red al descargar archivo' }));
    const response = await get('/api/v1/audit/events?q=Falla%20de%20red');
    expect(response.json().pagination.total).toBe(1);
    expect(response.json().data[0].service).toBe('imports');
  });

  it('devuelve 404 para un evento inexistente', async () => {
    const response = await get(`/api/v1/audit/events/${randomUUID()}`);
    expect(response.statusCode).toBe(404);
  });

  it('reconstruye la traza por correlación', async () => {
    const correlationId = `trace-${randomUUID()}`;
    await record(event({ action: 'ABSENCE_CREATE', correlationId }));
    await record(event({ action: 'ABSENCE_REVIEW', correlationId }));

    const response = await get(`/api/v1/audit/trace/${correlationId}`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data).toHaveLength(2);
    expect(response.json().data.map((row: { action: string }) => row.action)).toEqual([
      'ABSENCE_CREATE',
      'ABSENCE_REVIEW',
    ]);
  });

  it('agrega estadísticas por servicio y resultado', async () => {
    const response = await get('/api/v1/audit/stats?dateFrom=2000-01-01&dateTo=2100-01-01');
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data;
    expect(data.total).toBeGreaterThanOrEqual(6);
    expect(data.errors).toBeGreaterThanOrEqual(1);
    expect(data.byService.map((row: { service: string }) => row.service)).toEqual(
      expect.arrayContaining(['attendance', 'workers', 'imports']),
    );
    expect(data.byResult.ERROR).toBeGreaterThanOrEqual(1);
  });

  it('rechaza un rango de estadísticas invertido', async () => {
    const response = await get('/api/v1/audit/stats?dateFrom=2024-06-01&dateTo=2024-05-01');
    expect(response.statusCode).toBe(400);
  });

  it('exporta CSV con los filtros aplicados y audita la exportación', async () => {
    const before = auditEvents.length;
    const response = await get('/api/v1/audit/export?service=workers&format=CSV');
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    const lines = response.body.trim().split('\n');
    expect(lines[0]).toBe(
      'occurredAt,service,module,action,entity,entityId,userId,username,role,result,reason,correlationId',
    );
    expect(lines).toHaveLength(3);
    expect(lines.slice(1).every((line) => line.includes('workers'))).toBe(true);

    const audit = auditEvents.slice(before);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.action).toBe('AUDIT_EXPORT');
    expect(audit[0]!.after).toMatchObject({ format: 'CSV', rows: 2 });
  });
});

describe('seguridad e inmutabilidad', () => {
  it('solo el administrador puede leer la auditoría', async () => {
    for (const role of ['SUPERVISOR', 'VIEWER'] as const) {
      expect((await get('/api/v1/audit/events', as(role))).statusCode).toBe(403);
      expect((await get('/api/v1/audit/stats?dateFrom=2000-01-01&dateTo=2100-01-01', as(role))).statusCode).toBe(403);
      expect((await get('/api/v1/audit/export', as(role))).statusCode).toBe(403);
    }
  });

  it('impide modificar o eliminar eventos', async () => {
    const created = await record(event({ action: 'ATTENDANCE_DELETE' }));
    const id = created.json().id;
    await expect(
      db.query(`UPDATE audit_events SET reason = 'reescrito' WHERE id = $1`, [id]),
    ).rejects.toThrow(/inmutable/);
    await expect(db.query(`DELETE FROM audit_events WHERE id = $1`, [id])).rejects.toThrow(
      /inmutable/,
    );
    const detail = await get(`/api/v1/audit/events/${id}`);
    expect(detail.json().data.reason).toBeNull();
  });
});
