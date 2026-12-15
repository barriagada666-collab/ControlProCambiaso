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
import type { GanttQueryParams, GanttSources } from '../src/gantt.js';
import { registerCalendarRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
const departmentId = randomUUID();
const otherDepartmentId = randomUUID();
const workerId = randomUUID();
const otherWorkerId = randomUUID();
const auditEvents: AuditEvent[] = [];
const ganttCalls: GanttQueryParams[] = [];

const config: ServiceConfig = {
  name: 'calendar',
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

const fakeGantt: GanttSources = {
  async fetchAttendance(params) {
    ganttCalls.push(params);
    const all = [
      { workerId, departmentId, workDate: '2024-05-06', status: 'P', statusName: 'Presente' },
      {
        workerId: otherWorkerId,
        departmentId: otherDepartmentId,
        workDate: '2024-05-06',
        status: 'AT',
        statusName: 'Atraso',
      },
    ];
    return params.departmentId
      ? all.filter((item) => item.departmentId === params.departmentId)
      : all;
  },
  async fetchAbsences(params) {
    const all = [
      {
        workerId,
        departmentId,
        typeCode: 'LIC',
        typeName: 'Licencia médica',
        status: 'APPROVED',
        startDate: '2024-05-07',
        endDate: '2024-05-08',
      },
      {
        workerId: otherWorkerId,
        departmentId: otherDepartmentId,
        typeCode: 'Vac',
        typeName: 'Vacaciones',
        status: 'APPROVED',
        startDate: '2024-05-06',
        endDate: '2024-05-07',
      },
    ];
    return params.departmentId
      ? all.filter((item) => item.departmentId === params.departmentId)
      : all;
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

const del = (url: string, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'DELETE', url, headers });

let shiftId = '';

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'calendar',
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
  await registerCalendarRoutes(app, { gantt: fakeGantt });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('turnos y feriados', () => {
  it('crea un turno y rechaza códigos duplicados', async () => {
    const response = await post('/api/v1/calendar/shifts', {
      code: 'ADM-1',
      name: 'Administrativo',
      startTime: '08:00',
      endTime: '17:00',
      breakMinutes: 60,
    });
    expect(response.statusCode).toBe(201);
    shiftId = response.json().id;
    expect(response.json().crosses_midnight).toBe(false);

    const duplicate = await post('/api/v1/calendar/shifts', {
      code: 'ADM-1',
      name: 'Duplicado',
      startTime: '09:00',
      endTime: '18:00',
    });
    expect(duplicate.statusCode).toBe(409);
  });

  it('actualiza y desactiva un turno', async () => {
    const response = await put(`/api/v1/calendar/shifts/${shiftId}`, {
      name: 'Administrativo nocturno',
      startTime: '20:00',
      endTime: '05:00',
      breakMinutes: 30,
      color: '#123456',
      active: false,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().crosses_midnight).toBe(true);
    expect(response.json().active).toBe(false);
  });

  it('asigna un turno y detecta superposición', async () => {
    const active = await post('/api/v1/calendar/shifts', {
      code: 'OPS-1',
      name: 'Operativo',
      startTime: '08:00',
      endTime: '16:00',
    });
    expect(active.statusCode).toBe(201);
    const activeId = active.json().id;

    const assignment = await post(`/api/v1/calendar/shifts/${activeId}/assignments`, {
      workerId,
      departmentId,
      weekday: 1,
      validFrom: '2024-01-01',
    });
    expect(assignment.statusCode, assignment.body).toBe(201);
    expect(assignment.json().weekday).toBe(1);

    const overlap = await post(`/api/v1/calendar/shifts/${activeId}/assignments`, {
      workerId,
      departmentId,
      weekday: 1,
      validFrom: '2024-02-01',
    });
    expect(overlap.statusCode).toBe(409);

    const secondWorker = await post(`/api/v1/calendar/shifts/${activeId}/assignments`, {
      workerId: otherWorkerId,
      departmentId,
      weekday: 1,
      validFrom: '2024-01-01',
    });
    expect(secondWorker.statusCode, secondWorker.body).toBe(201);
    expect(secondWorker.json().id).not.toBe(assignment.json().id);
  });

  it('no asigna turnos inactivos', async () => {
    const response = await post(`/api/v1/calendar/shifts/${shiftId}/assignments`, {
      workerId: otherWorkerId,
      departmentId,
      weekday: 2,
      validFrom: '2024-01-01',
    });
    expect(response.statusCode).toBe(400);
  });

  it('lista asignaciones filtradas por trabajador', async () => {
    const response = await get(`/api/v1/calendar/assignments?workerId=${workerId}`);
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toHaveLength(1);
    expect(response.json().data[0].shiftCode).toBe('OPS-1');
  });

  it('crea, actualiza y lista feriados', async () => {
    const created = await post('/api/v1/calendar/holidays', {
      date: '2024-05-09',
      name: 'Día institucional',
      kind: 'INSTITUCIONAL',
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().date).toBe('2024-05-09');

    const updated = await post('/api/v1/calendar/holidays', {
      date: '2024-05-09',
      name: 'Día institucional Cambiaso',
      kind: 'INSTITUCIONAL',
      isWorkday: true,
    });
    expect(updated.statusCode).toBe(201);
    expect(updated.json().id).toBe(created.json().id);

    const list = await get('/api/v1/calendar/holidays?dateFrom=2024-05-01&dateTo=2024-05-31');
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0].name).toBe('Día institucional Cambiaso');
  });

  it('calcula los días del calendario con fin de semana y feriado', async () => {
    const response = await get('/api/v1/calendar/days?dateFrom=2024-05-10&dateTo=2024-05-13');
    expect(response.statusCode).toBe(200);
    const days = response.json().data as Array<{
      day: string;
      isWeekend: boolean;
      holidayName: string | null;
    }>;
    expect(days).toHaveLength(4);
    expect(days.find((day) => day.day === '2024-05-11')?.isWeekend).toBe(true);
    expect(days.find((day) => day.day === '2024-05-13')?.isWeekend).toBe(false);
  });

  it('elimina un feriado y devuelve 404 la segunda vez', async () => {
    const created = await post('/api/v1/calendar/holidays', {
      date: '2024-06-01',
      name: 'Feriado temporal',
    });
    const id = created.json().id;
    expect((await del(`/api/v1/calendar/holidays/${id}`)).statusCode).toBe(204);
    expect((await del(`/api/v1/calendar/holidays/${id}`)).statusCode).toBe(404);
  });
});

describe('permisos y carta gantt', () => {
  it('el visualizador consulta pero no crea turnos ni feriados', async () => {
    expect((await get('/api/v1/calendar/shifts', as('VIEWER'))).statusCode).toBe(200);
    expect(
      (await post('/api/v1/calendar/shifts', { code: 'X-1', name: 'X', startTime: '08:00', endTime: '09:00' }, as('VIEWER')))
        .statusCode,
    ).toBe(403);
    expect(
      (await post('/api/v1/calendar/holidays', { date: '2024-07-01', name: 'Feriado' }, as('VIEWER')))
        .statusCode,
    ).toBe(403);
  });

  it('el supervisor accede al calendario de consulta', async () => {
    const response = await get('/api/v1/calendar/days?dateFrom=2024-05-01&dateTo=2024-05-02', as('SUPERVISOR'));
    expect(response.statusCode).toBe(200);
  });

  it('combina asistencia, ausencia y feriado en la Carta Gantt', async () => {
    const response = await get(
      `/api/v1/calendar/gantt?dateFrom=2024-05-06&dateTo=2024-05-09&workerId=${workerId}`,
    );
    expect(response.statusCode).toBe(200);
    const body = response.json();
    const row = body.rows[0];
    expect(row.days).toHaveLength(4);
    expect(row.days[0].kind).toBe('ATTENDANCE');
    expect(row.days[0].status).toBe('P');
    expect(row.days[1].kind).toBe('ABSENCE');
    expect(row.days[1].label).toBe('Licencia médica');
    expect(row.days[3].kind).toBe('HOLIDAY');
    expect(row.days[3].label).toBe('Día institucional Cambiaso');
  });

  it('el supervisor solo consulta sus departamentos en la Carta Gantt', async () => {
    ganttCalls.length = 0;
    const response = await get(
      '/api/v1/calendar/gantt?dateFrom=2024-05-06&dateTo=2024-05-07',
      as('SUPERVISOR', { departments: [departmentId] }),
    );
    expect(response.statusCode).toBe(200);
    expect(ganttCalls).toHaveLength(1);
    expect(ganttCalls[0]?.departmentId).toBe(departmentId);
    expect(response.json().rows.map((row: { workerId: string }) => row.workerId)).toEqual([workerId]);
  });

  it('el supervisor no puede consultar otro departamento explícitamente', async () => {
    const response = await get(
      `/api/v1/calendar/gantt?dateFrom=2024-05-06&dateTo=2024-05-07&departmentId=${otherDepartmentId}`,
      as('SUPERVISOR', { departments: [departmentId] }),
    );
    expect(response.statusCode).toBe(403);
  });

  it('rechaza una Carta Gantt con rango invertido', async () => {
    const response = await get('/api/v1/calendar/gantt?dateFrom=2024-05-10&dateTo=2024-05-01');
    expect(response.statusCode).toBe(400);
  });

  it('expone feriados y Carta Gantt por la API interna', async () => {
    const holidays = await get('/internal/calendar/holidays', INTERNAL);
    expect(holidays.statusCode).toBe(200);
    const gantt = await get(
      '/internal/calendar/gantt?dateFrom=2024-05-06&dateTo=2024-05-07',
      INTERNAL,
    );
    expect(gantt.statusCode).toBe(200);
    expect(gantt.json().rows.length).toBeGreaterThanOrEqual(2);
  });

  it('registra auditoría de las mutaciones del calendario', () => {
    expect(auditEvents.some((event) => event.action === 'SHIFT_CREATE')).toBe(true);
    expect(auditEvents.some((event) => event.action === 'HOLIDAY_UPSERT')).toBe(true);
  });
});
