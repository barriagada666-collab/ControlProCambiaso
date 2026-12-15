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
import { registerAbsenceRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
const departmentId = randomUUID();
const otherDepartmentId = randomUUID();
const workerId = randomUUID();
const otherWorkerId = randomUUID();
const auditEvents: AuditEvent[] = [];

const config: ServiceConfig = {
  name: 'absences',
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

const request = (overrides: Record<string, unknown> = {}) => ({
  workerId,
  typeCode: 'PE',
  startDate: '2024-03-04',
  endDate: '2024-03-06',
  reason: 'Trámite administrativo personal',
  ...overrides,
});

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'absences',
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
  await registerAbsenceRoutes(app, { workers: fakeWorkers });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('ausencias', () => {
  it('expone los tipos con sus reglas de documentos', async () => {
    const response = await get('/api/v1/absences/types');
    expect(response.statusCode).toBe(200);
    const types = response.json().data as Array<{
      code: string;
      requiresDocument: boolean;
      sensitiveDocuments: boolean;
    }>;
    expect(types.map((type) => type.code)).toEqual(['PE', 'LIC', 'Vac', 'AC', 'AS']);
    expect(types.find((type) => type.code === 'LIC')).toMatchObject({
      requiresDocument: true,
      sensitiveDocuments: true,
    });
  });

  it('registra una solicitud calculando los días', async () => {
    const response = await post('/api/v1/absences', request());
    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      workerId,
      departmentId,
      typeCode: 'PE',
      daysCount: 3,
      status: 'PENDING',
      version: 1,
    });
  });

  it('rechaza ausencias superpuestas del mismo trabajador', async () => {
    const response = await post(
      '/api/v1/absences',
      request({ startDate: '2024-03-05', endDate: '2024-03-08' }),
    );
    expect(response.statusCode).toBe(409);
  });

  it('un supervisor solo opera en sus departamentos', async () => {
    const supervisor = as('SUPERVISOR', { departments: [departmentId] });
    const allowed = await post(
      '/api/v1/absences',
      request({ startDate: '2024-04-01', endDate: '2024-04-02' }),
      supervisor,
    );
    expect(allowed.statusCode).toBe(201);

    const denied = await post(
      '/api/v1/absences',
      request({ workerId: otherWorkerId, startDate: '2024-04-01', endDate: '2024-04-02' }),
      supervisor,
    );
    expect(denied.statusCode).toBe(403);

    const list = await get('/api/v1/absences?dateFrom=2024-01-01&dateTo=2024-12-31', supervisor);
    expect(list.statusCode).toBe(200);
    expect(
      (list.json().data as Array<{ departmentId: string }>).every(
        (absence) => absence.departmentId === departmentId,
      ),
    ).toBe(true);
  });

  it('el visualizador consulta pero no crea ni aprueba', async () => {
    expect((await get('/api/v1/absences', as('VIEWER'))).statusCode).toBe(200);
    expect(
      (await post('/api/v1/absences', request({ startDate: '2024-05-01', endDate: '2024-05-01' }), as('VIEWER')))
        .statusCode,
    ).toBe(403);
  });

  it('exige documento para aprobar una licencia y lo marca sensible', async () => {
    const created = await post(
      '/api/v1/absences',
      request({ typeCode: 'LIC', startDate: '2024-06-03', endDate: '2024-06-04' }),
    );
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().id;

    const withoutDocument = await post(`/api/v1/absences/${id}/review`, { decision: 'APPROVED' });
    expect(withoutDocument.statusCode).toBe(400);

    const document = await post(`/api/v1/absences/${id}/documents`, {
      filename: 'licencia.pdf',
      mimeType: 'application/pdf',
      storagePath: 'private/2024/licencia.pdf',
    });
    expect(document.statusCode, document.body).toBe(201);
    expect(document.json().sensitive).toBe(true);

    const approved = await post(`/api/v1/absences/${id}/review`, {
      decision: 'APPROVED',
      comment: 'Licencia verificada',
    });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json()).toMatchObject({
      status: 'APPROVED',
      reviewedByName: expect.any(String),
      version: 2,
    });

    const events = await get(`/api/v1/absences/${id}/events`);
    const types = (events.json().data as Array<{ eventType: string }>).map((event) => event.eventType);
    expect(types).toContain('CREATED');
    expect(types).toContain('STATUS_CHANGE');
    expect(auditEvents.some((event) => event.action === 'ABSENCE_REVIEW')).toBe(true);
  });

  it('exige motivo para rechazar', async () => {
    const created = await post(
      '/api/v1/absences',
      request({ startDate: '2024-07-01', endDate: '2024-07-01' }),
    );
    const id = created.json().id;
    expect((await post(`/api/v1/absences/${id}/review`, { decision: 'REJECTED' })).statusCode).toBe(400);
    const rejected = await post(`/api/v1/absences/${id}/review`, {
      decision: 'REJECTED',
      comment: 'No presentó respaldo',
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json().status).toBe('REJECTED');
  });

  it('aprueba vacaciones y permite anularlas antes de iniciar', async () => {
    const created = await post(
      '/api/v1/absences',
      request({
        workerId: otherWorkerId,
        typeCode: 'Vac',
        startDate: '2999-01-04',
        endDate: '2999-01-08',
      }),
    );
    expect(created.statusCode, created.body).toBe(201);
    const id = created.json().id;
    const approved = await post(`/api/v1/absences/${id}/review`, {
      decision: 'APPROVED',
      comment: 'Vacaciones programadas',
    });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json().status).toBe('APPROVED');

    const cancelled = await post(`/api/v1/absences/${id}/cancel`, {
      reason: 'Reprogramación solicitada por el trabajador',
    });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json().status).toBe('CANCELLED');
  });

  it('no anula dos veces la misma solicitud', async () => {
    const created = await post(
      '/api/v1/absences',
      request({ startDate: '2024-08-01', endDate: '2024-08-01' }),
    );
    const id = created.json().id;
    expect(
      (await post(`/api/v1/absences/${id}/cancel`, { reason: 'Duplicada por error' })).statusCode,
    ).toBe(200);
    expect(
      (await post(`/api/v1/absences/${id}/cancel`, { reason: 'Segundo intento de anulación' }))
        .statusCode,
    ).toBe(400);
  });

  it('resume solo ausencias aprobadas por tipo', async () => {
    const summaryWorker = randomUUID();
    directory.set(summaryWorker, {
      id: summaryWorker,
      rut: '22222222-2',
      fullName: 'Carla Rojas',
      departmentId,
      active: true,
    });
    const create = (overrides: Record<string, unknown>) =>
      post('/api/v1/absences', request({ workerId: summaryWorker, ...overrides }));
    const permit = await create({ startDate: '2024-11-04', endDate: '2024-11-06' });
    const license = await create({
      typeCode: 'LIC',
      startDate: '2024-11-11',
      endDate: '2024-11-12',
      documentRef: 'licencia-2024-11.pdf',
    });
    const pending = await create({ startDate: '2024-11-18', endDate: '2024-11-18' });
    for (const [id, comment] of [
      [permit.json().id, 'Aprobado'],
      [license.json().id, 'Licencia aprobada'],
    ] as const) {
      const review = await post(`/api/v1/absences/${id}/review`, { decision: 'APPROVED', comment });
      expect(review.statusCode, review.body).toBe(200);
    }
    expect(pending.statusCode).toBe(201);

    const summary = await get(
      `/api/v1/absences/summary?dateFrom=2024-11-01&dateTo=2024-11-30&departmentId=${departmentId}`,
    );
    expect(summary.statusCode).toBe(200);
    const row = (summary.json().data as Array<Record<string, string | number>>).find(
      (item) => item.workerId === summaryWorker,
    );
    expect(row).toMatchObject({ permits: 3, licenses: 2, totalDays: 5 });
  });

  it('la API interna crea sin usuario y es idempotente por referencia externa', async () => {
    const body = request({
      workerId: otherWorkerId,
      startDate: '2024-09-02',
      endDate: '2024-09-03',
      externalRef: 'import-ausencia-1',
    });
    const first = await post('/internal/absences', body, INTERNAL);
    expect(first.statusCode, first.body).toBe(201);
    const second = await post('/internal/absences', body, INTERNAL);
    expect(second.statusCode).toBe(409);
  });

  it('protege el historial: no se eliminan ausencias ni documentos', async () => {
    const created = await post(
      '/api/v1/absences',
      request({ startDate: '2024-10-01', endDate: '2024-10-01' }),
    );
    const id = created.json().id;
    await expect(db.query('DELETE FROM absence_requests WHERE id = $1', [id])).rejects.toThrow(
      /históricas/,
    );
    const document = await post(`/api/v1/absences/${id}/documents`, {
      filename: 'respaldo.pdf',
      mimeType: 'application/pdf',
      storagePath: 'private/respaldo.pdf',
    });
    await expect(
      db.query('DELETE FROM absence_documents WHERE id = $1', [document.json().id]),
    ).rejects.toThrow(/históricas/);
  });
});
