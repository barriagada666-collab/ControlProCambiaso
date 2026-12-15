import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import * as XLSX from 'xlsx';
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
  AttendanceGateway,
  AttendanceImportRecord,
  ExistingAttendance,
  WorkerInfo,
  WorkersDirectory,
} from '../src/directory.js';
import { registerImportRoutes } from '../src/routes.js';

const INTERNAL = { 'x-internal-token': TEST_INTERNAL_TOKEN };

let db: Db;
let app: FastifyInstance;
const auditEvents: AuditEvent[] = [];

const departmentId = randomUUID();
const workerA = randomUUID();
const workerB = randomUUID();
const workerC = randomUUID();
const workerInactive = randomUUID();

const config: ServiceConfig = {
  name: 'imports',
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

const workers: WorkersDirectory = {
  async findByRut(rut: string): Promise<WorkerInfo | null> {
    const table: Record<string, WorkerInfo> = {
      '12345678-5': {
        id: workerA,
        rut: '12345678-5',
        fullName: 'Ana Pérez',
        departmentId,
        departmentName: 'Operaciones',
        active: true,
      },
      '22222222-2': {
        id: workerB,
        rut: '22222222-2',
        fullName: 'Luis Soto',
        departmentId,
        departmentName: 'Operaciones',
        active: true,
      },
      '11111111-1': {
        id: workerC,
        rut: '11111111-1',
        fullName: 'María González',
        departmentId,
        departmentName: 'Administración',
        active: true,
      },
      '15555555-6': {
        id: workerInactive,
        rut: '15555555-6',
        fullName: 'Pedro Antiguo',
        departmentId,
        departmentName: 'Operaciones',
        active: false,
      },
    };
    return table[rut] ?? null;
  },
};

const existingAttendance: ExistingAttendance = {
  id: randomUUID(),
  workerId: workerB,
  workDate: '2024-05-06',
  status: 'P',
  checkIn: null,
  checkOut: null,
  source: 'MANUAL',
  notes: 'Registro manual de supervisión',
};

const bulkRecords: AttendanceImportRecord[] = [];
let failBulk = false;

const attendance: AttendanceGateway = {
  async find(workerId: string, workDate: string): Promise<ExistingAttendance | null> {
    return workerId === existingAttendance.workerId && workDate === existingAttendance.workDate
      ? existingAttendance
      : null;
  },
  async bulkImport(records: AttendanceImportRecord[]) {
    if (failBulk) throw new Error('Servicio de asistencia no disponible');
    bulkRecords.push(...records);
    return {
      inserted: records.map((record) => ({
        id: randomUUID(),
        externalRef: record.externalRef,
        workerId: record.workerId,
        workDate: record.workDate,
      })),
      skipped: 0,
    };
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

const post = (url: string, payload: unknown, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> });

const get = (url: string, headers: Record<string, string> = as('ADMIN')) =>
  app.inject({ method: 'GET', url, headers });

const HEADER = 'RUT;Nombre;Fecha;Estado;Entrada;Salida;Receptor;Observación';
const CSV = [
  HEADER,
  '12.345.678-5;Ana Pérez;06-05-2024;Presente;08:00;17:00;;',
  '18.765.432-7;Sin registro;06-05-2024;Presente;08:00;17:00;;',
  '12.345.678-9;RUT inválido;06-05-2024;Presente;08:00;17:00;;',
  '22.222.222-2;Conflicto;06-05-2024;Atraso;08:30;17:00;;',
  '22.222.222-2;Duplicado;06-05-2024;Presente;08:00;17:00;;',
  '11.111.111-1;Aviso;06-05-2024;Ausente con aviso;08:00;;María González;',
  '15.555.555-6;Inactivo;06-05-2024;Presente;08:00;17:00;;',
].join('\n');

let batchId = '';
let rowIds: string[] = [];

const rowsById = async (id: string) => {
  const response = await get(`/api/v1/imports/${id}/rows?pageSize=100`);
  expect(response.statusCode).toBe(200);
  return response.json().data as Array<Record<string, unknown>>;
};

beforeAll(async () => {
  const migrations = await loadMigrationsFromDir(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  );
  db = await createTestDb(migrations);
  app = await buildServer({
    name: 'imports',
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
  await registerImportRoutes(app, { workers, attendance });
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('carga y análisis', () => {
  it('crea el lote, detecta encabezados y resume los tipos de fila', async () => {
    const response = await post('/api/v1/imports', { sourceType: 'CSV', text: CSV });
    expect(response.statusCode, response.body).toBe(201);
    const body = response.json();
    batchId = body.batch.id;
    rowIds = body.rows.map((row: { id: string }) => row.id);
    expect(body.reused).toBe(false);
    expect(body.headers).toContain('RUT');
    expect(body.batch.totalRows).toBe(7);
    expect(body.batch.validRows).toBe(2);
    expect(body.batch.conflictRows).toBe(1);
    expect(body.batch.duplicateRows).toBe(1);
    expect(body.batch.errorRows).toBe(3);
    expect(body.batch.status).toBe('IN_REVIEW');
  });

  it('mapea los estados oficiales y normaliza fechas y horas', async () => {
    const rows = await rowsById(batchId);
    const newRow = rows.find((row) => row.rowNumber === 1)!;
    expect(newRow.statusCode).toBe('P');
    expect(newRow.workDate).toBe('2024-05-06');
    expect(String(newRow.checkIn)).toMatch(/^2024-05-06T08:00/);

    const lateRow = rows.find((row) => row.rowNumber === 4)!;
    expect(lateRow.statusCode).toBe('AT');
    expect((lateRow.importedData as Record<string, unknown>).lateMinutes).toBe(30);

    const noticeRow = rows.find((row) => row.rowNumber === 6)!;
    expect(noticeRow.statusCode).toBe('AC');
    const imported = noticeRow.importedData as Record<string, unknown>;
    expect(imported.noticeReceiver).toBe('María González');
    expect(imported.notifiedAt).toBeTruthy();
  });

  it('resuelve trabajadores por RUT y marca los errores', async () => {
    const rows = await rowsById(batchId);
    const unknown = rows.find((row) => row.rowNumber === 2)!;
    expect(unknown.kind).toBe('ERROR');
    expect(unknown.workerId).toBeNull();
    expect(String(unknown.aiReason)).toContain('no corresponde');

    const invalid = rows.find((row) => row.rowNumber === 3)!;
    expect(invalid.kind).toBe('ERROR');
    expect(String(invalid.aiReason)).toContain('RUT inválido');

    const inactive = rows.find((row) => row.rowNumber === 7)!;
    expect(inactive.kind).toBe('ERROR');
    expect(String(inactive.aiReason)).toContain('inactivo');
  });

  it('detecta conflictos con asistencias existentes y duplicados internos', async () => {
    const rows = await rowsById(batchId);
    const conflict = rows.find((row) => row.rowNumber === 4)!;
    expect(conflict.kind).toBe('CONFLICT');
    expect((conflict.existingData as Record<string, unknown>).status).toBe('P');
    expect(conflict.aiRecommendation).toBe('KEEP_EXISTING');

    const duplicate = rows.find((row) => row.rowNumber === 5)!;
    expect(duplicate.kind).toBe('DUPLICATE');
    expect(duplicate.aiRecommendation).toBe('KEEP_EXISTING');
  });

  it('es idempotente al reenviar el mismo archivo', async () => {
    const response = await post('/api/v1/imports', { sourceType: 'CSV', text: CSV });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.reused).toBe(true);
    expect(body.batch.id).toBe(batchId);
    expect(body.rows).toHaveLength(7);
  });

  it('lista, filtra y expone el historial del lote', async () => {
    const conflicts = await get(`/api/v1/imports/${batchId}/rows?kind=CONFLICT`);
    expect(conflicts.statusCode).toBe(200);
    expect(conflicts.json().pagination.total).toBe(1);

    const pending = await get(`/api/v1/imports/${batchId}/rows?decision=PENDING`);
    expect(pending.json().pagination.total).toBe(7);

    const events = await get(`/api/v1/imports/${batchId}/events`);
    expect(events.statusCode).toBe(200);
    const types = events.json().data.map((event: { event_type: string }) => event.event_type);
    expect(types).toContain('BATCH_ANALYZED');
    expect(types.filter((type: string) => type === 'ROW_ADDED')).toHaveLength(7);
  });

  it('restringe permisos y el acceso a lotes ajenos', async () => {
    const viewer = await post(
      '/api/v1/imports',
      { sourceType: 'CSV', text: CSV },
      as('VIEWER'),
    );
    expect(viewer.statusCode).toBe(403);

    const supervisor = await post(
      '/api/v1/imports',
      { sourceType: 'CSV', text: CSV },
      as('SUPERVISOR'),
    );
    expect(supervisor.statusCode).toBe(403);

    const foreign = await get(`/api/v1/imports/${batchId}`, as('SUPERVISOR'));
    expect(foreign.statusCode).toBe(404);

    const ownList = await get('/api/v1/imports', as('SUPERVISOR'));
    expect(ownList.statusCode).toBe(200);
    expect(ownList.json().data).toHaveLength(0);

    const adminList = await get('/api/v1/imports');
    expect(adminList.json().data).toHaveLength(1);
  });

  it('detecta el encabezado tras un preámbulo en texto pegado', async () => {
    const paste = [
      'Reporte de asistencia mayo',
      'RUT;Nombre;Fecha;Estado;Entrada',
      '12.345.678-5;Ana Pérez;07-05-2024;Presente;08:00',
    ].join('\n');
    const response = await post('/api/v1/imports', { sourceType: 'PASTE', text: paste });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].kind).toBe('NEW');
    expect(body.rows[0].workDate).toBe('2024-05-07');
    expect(body.batch.status).toBe('ANALYZED');
  });

  it('importa un archivo XLSX codificado en base64', async () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['RUT', 'Nombre', 'Fecha', 'Estado', 'Entrada'],
      ['12.345.678-5', 'Ana Pérez', '08-05-2024', 'Presente', '08:00'],
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Asistencia');
    const contentBase64 = XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });

    const response = await post('/api/v1/imports', {
      sourceType: 'XLSX',
      fileName: 'asistencia.xlsx',
      contentBase64,
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].kind).toBe('NEW');
    expect(body.rows[0].workDate).toBe('2024-05-08');
  });
});

describe('resolución y compromiso', () => {
  it('resuelve filas individuales y en bloque', async () => {
    const single = await post(`/api/v1/imports/${batchId}/rows/${rowIds[0]}/decision`, {
      decision: 'ACCEPT_IMPORTED',
    });
    expect(single.statusCode).toBe(200);
    expect(single.json().decision).toBe('ACCEPT_IMPORTED');

    const accept = await post(`/api/v1/imports/${batchId}/decisions/bulk`, {
      rowIds: [rowIds[3], rowIds[5]],
      decision: 'ACCEPT_IMPORTED',
    });
    expect(accept.statusCode).toBe(200);
    expect(accept.json().data).toHaveLength(2);

    const discard = await post(`/api/v1/imports/${batchId}/decisions/bulk`, {
      rowIds: [rowIds[1], rowIds[2], rowIds[4], rowIds[6]],
      decision: 'EXCLUDE',
    });
    expect(discard.statusCode).toBe(200);

    const rows = await rowsById(batchId);
    expect(rows.filter((row) => row.decision === 'PENDING')).toHaveLength(0);
    expect(rows.filter((row) => row.decision === 'ACCEPT_IMPORTED')).toHaveLength(3);
  });

  it('compromete las filas aceptadas contra el servicio de asistencia', async () => {
    const response = await post(`/api/v1/imports/${batchId}/commit`, {});
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('COMMITTED');
    expect(body.committedAt).toBeTruthy();
    expect(body.result.imported).toHaveLength(3);
    expect(bulkRecords).toHaveLength(3);
    expect(bulkRecords.every((record) => record.externalRef.startsWith(`import:${batchId}:`))).toBe(
      true,
    );
    expect(bulkRecords.find((record) => record.status === 'AT')?.lateMinutes).toBe(30);

    const rows = await rowsById(batchId);
    expect(rows.filter((row) => row.importedAt)).toHaveLength(3);
  });

  it('protege un lote ya comprometido', async () => {
    const decide = await post(`/api/v1/imports/${batchId}/rows/${rowIds[0]}/decision`, {
      decision: 'KEEP_EXISTING',
    });
    expect(decide.statusCode).toBe(400);

    const commit = await post(`/api/v1/imports/${batchId}/commit`, {});
    expect(commit.statusCode).toBe(400);
  });

  it('mantiene el lote en revisión si asistencia falla y permite reintentar', async () => {
    const csv = [
      'RUT;Nombre;Fecha;Estado;Entrada',
      '12.345.678-5;Ana Pérez;09-05-2024;Presente;08:00',
    ].join('\n');
    const created = await post('/api/v1/imports', { sourceType: 'CSV', text: csv });
    expect(created.statusCode).toBe(201);
    const retryBatchId = created.json().batch.id as string;
    const retryRowId = created.json().rows[0].id as string;

    const decide = await post(`/api/v1/imports/${retryBatchId}/rows/${retryRowId}/decision`, {
      decision: 'ACCEPT_IMPORTED',
    });
    expect(decide.statusCode).toBe(200);

    failBulk = true;
    const failed = await post(`/api/v1/imports/${retryBatchId}/commit`, {});
    expect(failed.statusCode).toBe(500);

    const afterFailure = await get(`/api/v1/imports/${retryBatchId}`);
    expect(afterFailure.json().status).toBe('IN_REVIEW');
    expect(afterFailure.json().errorMessage).toContain('no disponible');

    failBulk = false;
    const retried = await post(`/api/v1/imports/${retryBatchId}/commit`, {});
    expect(retried.statusCode).toBe(200);
    expect(retried.json().status).toBe('COMMITTED');
  });
});
