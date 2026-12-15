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
import type {
  AbsenceRecord,
  AbsenceSummaryRow,
  AttendanceRecord,
  AttendanceSummaryRow,
  WorkerRecord,
} from '../src/domain.js';
import type { ReportSources, RangeParams } from '../src/generator.js';
import { registerReportsRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
const auditEvents: AuditEvent[] = [];

const departmentA = randomUUID();
const departmentB = randomUUID();

const workers: WorkerRecord[] = [
  {
    id: randomUUID(),
    rut: '12345678-5',
    firstName: 'Ana',
    lastName: 'Pérez',
    fullName: 'Ana Pérez',
    departmentId: departmentA,
    departmentName: 'Operaciones',
    positionName: 'Operaria',
    laborStatus: 'ACTIVE',
    active: true,
  },
  {
    id: randomUUID(),
    rut: '22222222-2',
    firstName: 'Luis',
    lastName: 'Soto',
    fullName: 'Luis Soto',
    departmentId: departmentA,
    departmentName: 'Operaciones',
    positionName: 'Supervisor',
    laborStatus: 'ACTIVE',
    active: true,
  },
  {
    id: randomUUID(),
    rut: '11111111-1',
    firstName: 'María',
    lastName: 'González',
    fullName: 'María González',
    departmentId: departmentB,
    departmentName: 'Administración',
    positionName: 'Analista',
    laborStatus: 'ON_LEAVE',
    active: false,
  },
];

const attendanceRecords: AttendanceRecord[] = [
  {
    id: randomUUID(),
    workerId: workers[0]!.id,
    departmentId: departmentA,
    workDate: '2024-05-06',
    status: 'P',
    statusName: 'Presente',
    checkIn: '2024-05-06T11:00:00.000Z',
    checkOut: '2024-05-06T20:00:00.000Z',
  },
  {
    id: randomUUID(),
    workerId: workers[1]!.id,
    departmentId: departmentA,
    workDate: '2024-05-06',
    status: 'AT',
    statusName: 'Atraso',
    lateMinutes: 20,
  },
  {
    id: randomUUID(),
    workerId: workers[2]!.id,
    departmentId: departmentB,
    workDate: '2024-05-07',
    status: 'PE',
    statusName: 'Permiso',
  },
];

const attendanceSummary: AttendanceSummaryRow[] = [
  {
    workerId: workers[0]!.id,
    departmentId: departmentA,
    programmedDays: 5,
    attendedDays: 4,
    absentDays: 1,
    lateDays: 0,
    lateMinutes: 0,
    justifiedDays: 0,
    attendanceRate: 80,
  },
  {
    workerId: workers[1]!.id,
    departmentId: departmentA,
    programmedDays: 5,
    attendedDays: 4,
    absentDays: 0,
    lateDays: 1,
    lateMinutes: 20,
    justifiedDays: 1,
    attendanceRate: 80,
  },
  {
    workerId: workers[2]!.id,
    departmentId: departmentB,
    programmedDays: 2,
    attendedDays: 1,
    absentDays: 1,
    lateDays: 0,
    lateMinutes: 0,
    justifiedDays: 1,
    attendanceRate: '50.00',
  },
];

const absenceRecords: AbsenceRecord[] = [
  {
    id: randomUUID(),
    workerId: workers[2]!.id,
    departmentId: departmentB,
    typeCode: 'Vac',
    typeName: 'Vacaciones',
    status: 'APPROVED',
    startDate: '2024-05-07',
    endDate: '2024-05-10',
    daysCount: 4,
  },
];

const absenceSummary: AbsenceSummaryRow[] = [
  {
    workerId: workers[2]!.id,
    departmentId: departmentB,
    permits: 0,
    licenses: 0,
    vacations: 4,
    unjustifiedDays: 1,
    totalDays: 5,
  },
];

const scoped = (departmentId: string, departmentIds?: string[]): boolean =>
  !departmentIds || departmentIds.includes(departmentId);

const sources: ReportSources = {
  async listWorkers(params) {
    return workers.filter(
      (worker) =>
        scoped(worker.departmentId, params.departmentIds) &&
        (!params.workerId || worker.id === params.workerId),
    );
  },
  async listAttendance(params: RangeParams) {
    return attendanceRecords.filter((record) =>
      scoped(record.departmentId, params.departmentIds),
    );
  },
  async attendanceSummary(params) {
    return attendanceSummary.filter((row) => scoped(row.departmentId, params.departmentIds));
  },
  async listAbsences(params) {
    return absenceRecords.filter((record) => scoped(record.departmentId, params.departmentIds));
  },
  async absenceSummary(params) {
    return absenceSummary.filter((row) => scoped(row.departmentId, params.departmentIds));
  },
};

const config: ServiceConfig = {
  name: 'reports',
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

const adminId = randomUUID();
const supervisorId = randomUUID();

const admin = (): Record<string, string> => as('ADMIN', { id: adminId });
const supervisor = (departments: string[] = [departmentA]): Record<string, string> =>
  as('SUPERVISOR', { id: supervisorId, departments });

const get = (url: string, headers: Record<string, string> = admin()) =>
  app.inject({ method: 'GET', url, headers });

const post = (url: string, payload: unknown, headers: Record<string, string> = admin()) =>
  app.inject({
    method: 'POST',
    url,
    headers,
    payload: payload as Record<string, unknown>,
  });

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'reports',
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
  await registerReportsRoutes(app, { sources });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('catálogo y tablero', () => {
  it('expone las plantillas activas', async () => {
    const response = await get('/api/v1/reports/catalog');
    expect(response.statusCode, response.body).toBe(200);
    const codes = response.json().data.map((template: { code: string }) => template.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'ATTENDANCE_PERIOD',
        'ABSENCES_PERIOD',
        'WORKER_ROSTER',
        'DASHBOARD_PERIOD',
      ]),
    );
  });

  it('calcula el tablero consolidado para el administrador', async () => {
    const response = await get(
      '/api/v1/reports/dashboard?dateFrom=2024-05-01&dateTo=2024-05-31',
    );
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data.summary;
    expect(data.workers).toBe(3);
    expect(data.programmedDays).toBe(12);
    expect(data.attendedDays).toBe(9);
    expect(data.attendanceRate).toBe(75);
    expect(data.vacations).toBe(4);
    expect(data.unjustifiedDays).toBe(1);
  });

  it('limita el tablero del supervisor a sus departamentos', async () => {
    const response = await get('/api/v1/reports/dashboard?dateFrom=2024-05-01&dateTo=2024-05-31', supervisor());
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json().data.summary;
    expect(data.workers).toBe(2);
    expect(data.programmedDays).toBe(10);
    expect(data.attendanceRate).toBe(80);
    expect(data.vacations).toBe(0);
  });

  it('rechaza un departamento fuera del ámbito del supervisor', async () => {
    const response = await get(
      `/api/v1/reports/dashboard?dateFrom=2024-05-01&dateTo=2024-05-31&departmentId=${departmentB}`,
      supervisor(),
    );
    expect(response.statusCode).toBe(403);
  });

  it('valida el rango de fechas', async () => {
    const response = await get('/api/v1/reports/dashboard?dateFrom=2024-06-01&dateTo=2024-05-01');
    expect(response.statusCode).toBe(400);
  });

  it('permite al visualizador consultar el tablero', async () => {
    const response = await get(
      '/api/v1/reports/dashboard?dateFrom=2024-05-01&dateTo=2024-05-31',
      as('VIEWER'),
    );
    expect(response.statusCode, response.body).toBe(200);
  });
});

describe('ejecuciones de informes', () => {
  let attendanceRunId = '';
  let rosterRunId = '';

  it('genera y persiste un informe de asistencia', async () => {
    const response = await post('/api/v1/reports/runs', {
      template: 'ATTENDANCE_PERIOD',
      dateFrom: '2024-05-01',
      dateTo: '2024-05-31',
    });
    expect(response.statusCode, response.body).toBe(201);
    const run = response.json().data;
    attendanceRunId = run.id;
    expect(run.status).toBe('COMPLETED');
    expect(run.rowCount).toBe(3);
    expect(run.result.table.rows).toHaveLength(3);
    expect(run.result.summary.attendanceRate).toBe(75);
    expect(run.requestedBy).toBe(adminId);
  });

  it('genera la nómina sin fechas y con alcance del supervisor', async () => {
    const response = await post(
      '/api/v1/reports/runs',
      { template: 'WORKER_ROSTER' },
      supervisor(),
    );
    expect(response.statusCode, response.body).toBe(201);
    const run = response.json().data;
    rosterRunId = run.id;
    expect(run.rowCount).toBe(2);
    expect(run.departmentIds).toEqual([departmentA]);
    expect(run.result.table.rows.every((row: { departmentId: string }) => row.departmentId === departmentA)).toBe(true);
  });

  it('exige fecha en los informes por período', async () => {
    const response = await post('/api/v1/reports/runs', { template: 'ATTENDANCE_PERIOD' });
    expect(response.statusCode).toBe(400);
  });

  it('rechaza plantillas desconocidas', async () => {
    const response = await post('/api/v1/reports/runs', {
      template: 'NOT_A_TEMPLATE',
      dateFrom: '2024-05-01',
      dateTo: '2024-05-31',
    });
    expect(response.statusCode).toBe(400);
  });

  it('impide que el visualizador genere informes', async () => {
    const response = await post(
      '/api/v1/reports/runs',
      { template: 'WORKER_ROSTER' },
      as('VIEWER'),
    );
    expect(response.statusCode).toBe(403);
  });

  it('lista el historial propio y el completo para el administrador', async () => {
    const own = await get('/api/v1/reports/runs', supervisor());
    expect(own.statusCode).toBe(200);
    expect(own.json().data.map((run: { id: string }) => run.id)).toEqual([rosterRunId]);

    const all = await get('/api/v1/reports/runs');
    expect(all.json().pagination.total).toBe(2);
  });

  it('protege el acceso al detalle de informes ajenos', async () => {
    const foreign = await get(`/api/v1/reports/runs/${attendanceRunId}`, supervisor());
    expect(foreign.statusCode).toBe(403);

    const own = await get(`/api/v1/reports/runs/${rosterRunId}`, supervisor());
    expect(own.statusCode).toBe(200);
    expect(own.json().data.template).toBe('WORKER_ROSTER');
  });

  it('exporta el informe en CSV y JSON', async () => {
    const csv = await get(`/api/v1/reports/runs/${rosterRunId}/export?format=CSV`);
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('.csv');
    const [header, first] = csv.body.split('\n');
    expect(header).toBe('rut,fullName,departmentId,departmentName,positionName,laborStatus,active');
    expect(first).toContain('12345678-5');

    const json = await get(`/api/v1/reports/runs/${rosterRunId}/export?format=JSON`);
    expect(json.statusCode).toBe(200);
    expect(json.json().template).toBe('WORKER_ROSTER');
  });

  it('no permite exportar un informe inexistente', async () => {
    const response = await get(`/api/v1/reports/runs/${randomUUID()}/export`);
    expect(response.statusCode).toBe(404);
  });

  it('protege el historial de informes terminados', async () => {
    await expect(db.query(`DELETE FROM report_runs WHERE id = $1`, [attendanceRunId])).rejects.toThrow(
      /No se puede eliminar/,
    );
    await expect(
      db.query(`UPDATE report_runs SET row_count = 99 WHERE id = $1`, [attendanceRunId]),
    ).rejects.toThrow(/ya está cerrada/);
  });

  it('registra auditoría de las generaciones', async () => {
    expect(
      auditEvents.filter((event) => event.module === 'reports' && event.action === 'REPORT_RUN'),
    ).toHaveLength(2);
  });
});
