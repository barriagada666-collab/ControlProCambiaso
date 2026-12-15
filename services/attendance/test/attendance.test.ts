import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NotFoundError,
  ROLE_PERMISSIONS,
  buildServer,
  loadMigrationsFromDir,
  type AuditEvent,
  type Db,
  type Role,
  type ServiceConfig,
} from '@controlpro/platform';
import { TEST_INTERNAL_TOKEN, TEST_JWT_SECRET, createTestDb } from '@controlpro/platform/testing';
import type { WorkerInfo, WorkersDirectory } from '../src/directory.js';
import { registerAttendanceRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
const departmentId = randomUUID();
const otherDepartmentId = randomUUID();
const workerId = randomUUID();
const otherWorkerId = randomUUID();
const auditEvents: AuditEvent[] = [];

const config: ServiceConfig = {
  name: 'attendance',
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

const directory = new Map<string, WorkerInfo>([
  [workerId, { id: workerId, rut: '12345678-5', fullName: 'Ana Pérez', departmentId, active: true }],
  [
    otherWorkerId,
    {
      id: otherWorkerId,
      rut: '11111111-1',
      fullName: 'Bruno Díaz',
      departmentId: otherDepartmentId,
      active: true,
    },
  ],
]);

const fakeWorkers: WorkersDirectory = {
  async getWorker(id) {
    const worker = directory.get(id);
    if (!worker) throw new NotFoundError('Trabajador', id);
    return worker;
  },
  async getWorkerByRut(rut) {
    const worker = [...directory.values()].find((item) => item.rut === rut);
    if (!worker) throw new NotFoundError('Trabajador con RUT', rut);
    return worker;
  },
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

const get = (url: string, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'GET', url, headers });

const post = (url: string, payload: unknown, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> });

const put = (url: string, payload: unknown, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'PUT', url, headers, payload: payload as Record<string, unknown> });

const payload = (overrides: Record<string, unknown> = {}) => ({
  workerId,
  workDate: '2024-05-06',
  status: 'P',
  ...overrides,
});

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'attendance',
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
  await registerAttendanceRoutes(app, { workers: fakeWorkers });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('asistencia', () => {
  it('expone los nueve estados oficiales con sus reglas', async () => {
    const response = await get('/api/v1/attendance/statuses');
    expect(response.statusCode).toBe(200);
    const statuses = response.json().data as Array<{
      code: string;
      countsAsAttendance: boolean;
      isWorkday: boolean;
    }>;
    expect(statuses).toHaveLength(9);
    expect(statuses.map((status) => status.code)).toEqual([
      'P',
      'AT',
      'AC',
      'AS',
      'PE',
      'LIC',
      'LB',
      'FE',
      'Vac',
    ]);
    expect(statuses.find((status) => status.code === 'P')?.countsAsAttendance).toBe(true);
    expect(statuses.find((status) => status.code === 'FE')?.isWorkday).toBe(false);
  });

  it('registra asistencia usando el departamento real del trabajador', async () => {
    const response = await post('/api/v1/attendance', payload());
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      workerId,
      departmentId,
      status: 'P',
      statusName: 'Presente',
      version: 1,
    });
  });

  it('rechaza un segundo registro del mismo trabajador y fecha', async () => {
    const response = await post('/api/v1/attendance', payload({ status: 'AS' }));
    expect(response.statusCode).toBe(409);
  });

  it('exige minutos de atraso cuando el estado es AT', async () => {
    const invalid = await post('/api/v1/attendance', payload({ workDate: '2024-05-07', status: 'AT' }));
    expect(invalid.statusCode).toBe(400);
    const valid = await post(
      '/api/v1/attendance',
      payload({ workDate: '2024-05-07', status: 'AT', lateMinutes: 15 }),
    );
    expect(valid.statusCode).toBe(201);
    expect(valid.json().lateMinutes).toBe(15);
  });

  it('exige aviso y receptor cuando el estado es AC', async () => {
    const invalid = await post('/api/v1/attendance', payload({ workDate: '2024-05-08', status: 'AC' }));
    expect(invalid.statusCode).toBe(400);
    const valid = await post(
      '/api/v1/attendance',
      payload({
        workDate: '2024-05-08',
        status: 'AC',
        notifiedAt: '2024-05-08T08:10:00-04:00',
        noticeReceiver: 'Jefatura de Enfermería',
      }),
    );
    expect(valid.statusCode).toBe(201);
    expect(valid.json()).toMatchObject({
      status: 'AC',
      noticeReceiver: 'Jefatura de Enfermería',
    });
  });

  it('no permite registrar fechas futuras', async () => {
    const response = await post('/api/v1/attendance', payload({ workDate: '2999-01-01' }));
    expect(response.statusCode).toBe(400);
  });

  it('un supervisor solo registra y consulta en sus departamentos', async () => {
    const supervisor = as('SUPERVISOR', { departments: [departmentId] });
    const allowed = await post(
      '/api/v1/attendance',
      payload({ workDate: '2024-05-09' }),
      supervisor,
    );
    expect(allowed.statusCode).toBe(201);

    const denied = await post(
      '/api/v1/attendance',
      payload({ workerId: otherWorkerId, workDate: '2024-05-09' }),
      supervisor,
    );
    expect(denied.statusCode).toBe(403);

    const list = await get('/api/v1/attendance?dateFrom=2024-05-01&dateTo=2024-05-31', supervisor);
    expect(list.statusCode).toBe(200);
    expect(
      (list.json().data as Array<{ departmentId: string }>).every(
        (record) => record.departmentId === departmentId,
      ),
    ).toBe(true);
  });

  it('el visualizador consulta pero no registra', async () => {
    expect((await get('/api/v1/attendance', as('VIEWER'))).statusCode).toBe(200);
    const response = await post(
      '/api/v1/attendance',
      payload({ workDate: '2024-05-10' }),
      as('VIEWER'),
    );
    expect(response.statusCode).toBe(403);
  });

  it('filtra por rango de fechas, estado y trabajador', async () => {
    const response = await get(
      `/api/v1/attendance?dateFrom=2024-05-07&dateTo=2024-05-07&status=AT&workerId=${workerId}`,
    );
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.pagination.total).toBe(1);
    expect(body.data[0].status).toBe('AT');
  });

  it('corrige un registro, sube la versión y guarda historial', async () => {
    const created = await post(
      '/api/v1/attendance',
      payload({ workDate: '2024-05-13', justification: 'Sin novedad' }),
    );
    const id = created.json().id;
    const updated = await put(`/api/v1/attendance/${id}`, {
      status: 'PE',
      justification: 'Permiso administrativo aprobado',
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ id, status: 'PE', version: 2 });

    const events = await get(`/api/v1/attendance/${id}/events`);
    expect(events.statusCode).toBe(200);
    const types = (events.json().data as Array<{ eventType: string }>).map((event) => event.eventType);
    expect(types).toContain('INSERT');
    expect(types).toContain('STATUS_CHANGE');
    expect(auditEvents.some((event) => event.action === 'ATTENDANCE_UPDATE')).toBe(true);
  });

  it('calcula el porcentaje sin contar días libres ni feriados', async () => {
    const summaryWorker = randomUUID();
    directory.set(summaryWorker, {
      id: summaryWorker,
      rut: '22222222-2',
      fullName: 'Carla Rojas',
      departmentId,
      active: true,
    });
    const dates = [
      { workDate: '2024-06-03', status: 'P' },
      { workDate: '2024-06-04', status: 'LB' },
      { workDate: '2024-06-05', status: 'FE' },
    ];
    for (const [index, item] of dates.entries()) {
      const response = await post(
        '/api/v1/attendance',
        payload({
          workerId: summaryWorker,
          workDate: item.workDate,
          status: item.status,
          externalRef: `resumen-${index}`,
        }),
      );
      expect(response.statusCode, response.body).toBe(201);
    }
    const summary = await get(
      `/api/v1/attendance/summary?dateFrom=2024-06-01&dateTo=2024-06-30&workerId=${summaryWorker}`,
    );
    expect(summary.statusCode).toBe(200);
    expect(summary.json().data[0]).toMatchObject({
      programmedDays: 1,
      attendedDays: 1,
      attendanceRate: 100,
    });
  });

  it('la carga masiva es idempotente por referencia externa', async () => {
    const records = [
      payload({ workDate: '2024-07-01', externalRef: 'lote-1' }),
      payload({
        workerId: otherWorkerId,
        workDate: '2024-07-01',
        status: 'AT',
        lateMinutes: 20,
        externalRef: 'lote-2',
      }),
    ];
    const first = await post('/api/v1/attendance/bulk', { records });
    expect(first.statusCode).toBe(200);
    expect(first.json().inserted).toHaveLength(2);
    const second = await post('/api/v1/attendance/bulk', { records });
    expect(second.statusCode).toBe(200);
    expect(second.json().inserted).toHaveLength(0);
    expect(second.json().skipped).toHaveLength(2);
  });

  it('revierte todo el lote si un registro falla', async () => {
    const before = await get('/api/v1/attendance?dateFrom=2024-08-01&dateTo=2024-08-31');
    const response = await post('/api/v1/attendance/bulk', {
      records: [
        payload({ workDate: '2024-08-01' }),
        payload({ workDate: '2999-01-01', status: 'AS' }),
      ],
    });
    expect(response.statusCode).toBe(400);
    const after = await get('/api/v1/attendance?dateFrom=2024-08-01&dateTo=2024-08-31');
    expect(after.json().pagination.total).toBe(before.json().pagination.total);
  });

  it('la API interna opera sin usuario y también valida al trabajador', async () => {
    const response = await post(
      '/internal/attendance/bulk',
      { records: [payload({ workDate: '2024-09-02', source: 'IMPORT', externalRef: 'imp-1' })] },
      INTERNAL,
    );
    expect(response.statusCode).toBe(200);
    expect(response.json().inserted).toHaveLength(1);

    const unknown = await post(
      '/internal/attendance/bulk',
      { records: [payload({ workerId: randomUUID(), workDate: '2024-09-03' })] },
      INTERNAL,
    );
    expect(unknown.statusCode).toBe(404);
  });

  it('no elimina registros históricos', async () => {
    const record = await post('/api/v1/attendance', payload({ workDate: '2024-10-01' }));
    expect(record.statusCode).toBe(201);
    await expect(
      db.query('DELETE FROM attendance_records WHERE id = $1', [record.json().id]),
    ).rejects.toThrow(/históricos/);
  });
});
