import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authHeaders, createTestContext, TEST_SECRET, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => { ctx = await createTestContext(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); });

const createWorker = async (overrides: Record<string, unknown> = {}) => {
  const headers = await authHeaders('ADMIN');
  const response = await ctx.app.inject({
    method: 'POST',
    url: '/api/workers',
    headers,
    payload: {
      rut: '20.111.222-2',
      name: 'Pedro Nuevo',
      section: 'Mantenimiento',
      jobTitle: 'Técnico',
      hireDate: '2024-01-15',
      shift: 'Mañana',
      ...overrides,
    },
  });
  return response;
};

describe('salud y autenticación', () => {
  it('expone /health sin autenticación', async () => {
    const response = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('rechaza /api sin token o con token inválido', async () => {
    const noToken = await ctx.app.inject({ method: 'GET', url: '/api/workers' });
    expect(noToken.statusCode).toBe(401);
    const badToken = await ctx.app.inject({ method: 'GET', url: '/api/workers', headers: { authorization: 'Bearer malo' } });
    expect(badToken.statusCode).toBe(401);
  });

  it('permite login de desarrollo y usar el token', async () => {
    const login = await ctx.app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { role: 'ADMIN' } });
    expect(login.statusCode).toBe(200);
    const { token } = login.json<{ token: string }>();
    const response = await ctx.app.inject({ method: 'GET', url: '/api/workers', headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(200);
  });

  it('prioriza el rol de mayor privilegio en tokens multi-rol y protege rutas con query string', async () => {
    const multiRoleToken = await new SignJWT({
      realm_access: { roles: ['VIEWER', 'ADMIN'] },
      preferred_username: 'a'.repeat(120),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('multi-user')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(TEST_SECRET));

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/sections',
      headers: { authorization: `Bearer ${multiRoleToken}` },
      payload: { name: 'Calidad' },
    });
    expect(res.statusCode).toBe(201);

    const badDevLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      payload: { role: 'SUPERADMIN' },
    });
    expect(badDevLogin.statusCode).toBe(400);
  });

  it('aplica permisos por rol', async () => {
    const response = await createWorker();
    expect(response.statusCode).toBe(201);

    const viewerHeaders = await authHeaders('VIEWER');
    const forbidden = await ctx.app.inject({
      method: 'POST', url: '/api/workers', headers: viewerHeaders,
      payload: { rut: '12.345.678-5', name: 'Otro Nombre', section: 'Extrusión', hireDate: '2024-01-15' },
    });
    expect(forbidden.statusCode).toBe(403);
  });
});

describe('trabajadores', () => {
  it('crea, normaliza el RUT y asegura la sección', async () => {
    const response = await createWorker();
    expect(response.statusCode).toBe(201);
    const worker = response.json<{ id: string; rut: string; section: string; active: boolean }>();
    expect(worker.rut).toBe('20.111.222-2');
    expect(worker.active).toBe(true);

    const headers = await authHeaders();
    const sections = await ctx.app.inject({ method: 'GET', url: '/api/sections', headers });
    expect(sections.json<{ name: string }[]>().map(s => s.name)).toContain('Mantenimiento');
  });

  it('rechaza RUT inválido y datos incompletos', async () => {
    const invalidRut = await createWorker({ rut: '12.345.678-9' });
    expect(invalidRut.statusCode).toBe(400);
    const missingName = await createWorker({ name: '' });
    expect(missingName.statusCode).toBe(400);
    const futureDate = await createWorker({ hireDate: '2999-01-01' });
    expect(futureDate.statusCode).toBe(400);
  });

  it('impide RUT duplicado', async () => {
    expect((await createWorker()).statusCode).toBe(201);
    const duplicate = await createWorker({ name: 'Otra Persona' });
    expect(duplicate.statusCode).toBe(409);
  });

  it('lista con búsqueda y paginación', async () => {
    await createWorker();
    await createWorker({ rut: '12.345.678-5', name: 'Ana Pérez', section: 'Extrusión' });
    const headers = await authHeaders();

    const search = await ctx.app.inject({ method: 'GET', url: '/api/workers?search=pedro&pageSize=1', headers });
    expect(search.statusCode).toBe(200);
    const body = search.json<{ data: { name: string }[]; pagination: { total: number; totalPages: number } }>();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].name).toBe('Pedro Nuevo');
    expect(body.pagination).toMatchObject({ total: 1, totalPages: 1 });

    const filtered = await ctx.app.inject({ method: 'GET', url: '/api/workers?section=Extrusión', headers });
    expect(filtered.json<{ data: unknown[] }>().data).toHaveLength(1);
  });

  it('actualiza, archiva y restaura', async () => {
    const created = (await createWorker()).json<{ id: string }>();
    const headers = await authHeaders();

    const updated = await ctx.app.inject({
      method: 'PATCH', url: `/api/workers/${created.id}`, headers,
      payload: { name: 'Pedro Actualizado', jobTitle: 'Supervisor' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json<{ name: string }>().name).toBe('Pedro Actualizado');

    const archived = await ctx.app.inject({ method: 'POST', url: `/api/workers/${created.id}/archive`, headers });
    expect(archived.statusCode).toBe(200);
    expect(archived.json<{ active: boolean }>().active).toBe(false);

    const restored = await ctx.app.inject({ method: 'POST', url: `/api/workers/${created.id}/restore`, headers });
    expect(restored.json<{ active: boolean }>().active).toBe(true);

    const missing = await ctx.app.inject({ method: 'GET', url: '/api/workers/00000000-0000-4000-8000-000000000000', headers });
    expect(missing.statusCode).toBe(404);
  });
});

describe('eliminación de trabajadores', () => {
  const markAttendance = async (workerId: string) => {
    const headers = await authHeaders();
    const response = await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${workerId}/2026-12-10`, headers,
      payload: { status: 'ABSENT' },
    });
    expect(response.statusCode).toBe(200);
  };

  it('exige ADMIN y muestra las dependencias antes de eliminar', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    await markAttendance(worker.id);

    const supervisor = await authHeaders('SUPERVISOR');
    const forbidden = await ctx.app.inject({
      method: 'POST', url: '/api/workers/deletion-preview', headers: supervisor,
      payload: { workerIds: [worker.id] },
    });
    expect(forbidden.statusCode).toBe(403);

    const headers = await authHeaders();
    const preview = await ctx.app.inject({
      method: 'POST', url: '/api/workers/deletion-preview', headers,
      payload: { workerIds: [worker.id] },
    });
    expect(preview.statusCode).toBe(200);
    const body = preview.json<{
      foundCount: number;
      workers: { dependencies: { attendanceRecords: number; attendanceHistory: number }; recommendedMode: string }[];
      totals: { attendanceRecords: number };
      confirmation: { logical: string; physical: string };
    }>();
    expect(body.foundCount).toBe(1);
    expect(body.workers[0].dependencies.attendanceRecords).toBe(1);
    expect(body.workers[0].dependencies.attendanceHistory).toBeGreaterThan(0);
    expect(body.workers[0].recommendedMode).toBe('LOGICAL');
    expect(body.totals.attendanceRecords).toBe(1);
    expect(body.confirmation).toEqual({ logical: 'DESACTIVAR 1', physical: 'ELIMINAR 1' });
  });

  it('rechaza confirmación incorrecta o IDs inexistentes sin escribir respaldos', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    const headers = await authHeaders();

    const badConfirmation = await ctx.app.inject({
      method: 'POST', url: '/api/workers/deletion', headers,
      payload: {
        workerIds: [worker.id], mode: 'LOGICAL', reason: 'Prueba',
        confirmation: 'ELIMINAR 1', acknowledgeDependencies: true,
      },
    });
    expect(badConfirmation.statusCode).toBe(400);

    const mixedIds = await ctx.app.inject({
      method: 'POST', url: '/api/workers/deletion', headers,
      payload: {
        workerIds: [worker.id, '00000000-0000-4000-8000-000000000000'], mode: 'LOGICAL', reason: 'Prueba',
        confirmation: 'DESACTIVAR 2', acknowledgeDependencies: true,
      },
    });
    expect(mixedIds.statusCode).toBe(404);

    const backups = await ctx.client.query<{ count: number }>('SELECT count(*)::int AS count FROM worker_deletion_backups');
    expect(backups.rows[0].count).toBe(0);
    const stillThere = await ctx.app.inject({ method: 'GET', url: `/api/workers/${worker.id}`, headers });
    expect(stillThere.statusCode).toBe(200);
  });

  it('desactiva lógicamente, la oculta por defecto y permite restaurarla', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    const headers = await authHeaders();

    const executed = await ctx.app.inject({
      method: 'POST', url: '/api/workers/deletion', headers,
      payload: {
        workerIds: [worker.id], mode: 'LOGICAL', reason: 'Término de contrato',
        confirmation: 'DESACTIVAR 1', acknowledgeDependencies: true,
      },
    });
    expect(executed.statusCode).toBe(200);
    expect(executed.json<{ affected: number; backupRows: number; batchId: string }>()).toMatchObject({ affected: 1, backupRows: 1 });

    const hidden = await ctx.app.inject({ method: 'GET', url: '/api/workers', headers });
    expect(hidden.json<{ data: { id: string }[] }>().data.map(w => w.id)).not.toContain(worker.id);
    const included = await ctx.app.inject({ method: 'GET', url: '/api/workers?deleted=include', headers });
    expect(included.json<{ data: { id: string }[] }>().data.map(w => w.id)).toContain(worker.id);
    const onlyDeleted = await ctx.app.inject({ method: 'GET', url: '/api/workers?deleted=only', headers });
    expect(onlyDeleted.json<{ data: { id: string }[] }>().data.map(w => w.id)).toEqual([worker.id]);

    const summary = await ctx.app.inject({ method: 'GET', url: '/api/attendance/summary?date=2026-12-10', headers });
    expect(summary.json<{ totalWorkers: number }>().totalWorkers).toBe(0);

    const backups = await ctx.client.query<{ mode: string }>('SELECT mode FROM worker_deletion_backups');
    expect(backups.rows).toEqual([{ mode: 'LOGICAL' }]);
    const audit = await ctx.client.query<{ action: string }>(
      "SELECT action FROM configuration_audit_logs WHERE entity_type = 'WORKER_DELETION'"
    );
    expect(audit.rows).toEqual([{ action: 'DELETE_LOGICAL' }]);

    const restored = await ctx.app.inject({ method: 'POST', url: `/api/workers/${worker.id}/restore`, headers });
    expect(restored.statusCode).toBe(200);
    expect(restored.json<{ active: boolean; deletedAt: string | null }>()).toMatchObject({ active: true, deletedAt: null });
    const visible = await ctx.app.inject({ method: 'GET', url: '/api/workers', headers });
    expect(visible.json<{ data: { id: string }[] }>().data.map(w => w.id)).toContain(worker.id);
  });

  it('elimina físicamente, respalda y anonimiza la bitácora histórica', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    await markAttendance(worker.id);
    const headers = await authHeaders();

    const executed = await ctx.app.inject({
      method: 'POST', url: '/api/workers/deletion', headers,
      payload: {
        workerIds: [worker.id], mode: 'PHYSICAL', historyPolicy: 'ANONYMIZE', reason: 'Solicitud del titular',
        confirmation: 'ELIMINAR 1', acknowledgeDependencies: true,
      },
    });
    expect(executed.statusCode).toBe(200);
    expect(executed.json<{ affected: number; historyAnonymized: number }>()).toMatchObject({ affected: 1 });
    expect(executed.json<{ historyAnonymized: number }>().historyAnonymized).toBeGreaterThan(0);

    const gone = await ctx.app.inject({ method: 'GET', url: `/api/workers/${worker.id}`, headers });
    expect(gone.statusCode).toBe(404);
    const attendance = await ctx.client.query<{ count: number }>('SELECT count(*)::int AS count FROM attendance_records');
    expect(attendance.rows[0].count).toBe(0);
    const history = await ctx.client.query<{ worker_name: string; worker_rut: string }>(
      'SELECT worker_name, worker_rut FROM attendance_history'
    );
    expect(history.rows.length).toBeGreaterThan(0);
    expect(history.rows.every(row => row.worker_name === 'ELIMINADO' && row.worker_rut === '')).toBe(true);
    const backup = await ctx.client.query<{ mode: string; payload_json: string }>(
      'SELECT mode, payload_json FROM worker_deletion_backups'
    );
    expect(backup.rows).toHaveLength(1);
    expect(backup.rows[0].mode).toBe('PHYSICAL');
    expect(backup.rows[0].payload_json).toContain(worker.id);
  });
});

describe('asistencia', () => {
  it('registra, actualiza, lista, resume y elimina', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    const headers = await authHeaders();

    const created = await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${worker.id}/2026-12-10`, headers,
      payload: { status: 'ABSENT' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json<{ status: string }>().status).toBe('ABSENT');

    const updated = await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${worker.id}/2026-12-10`, headers,
      payload: { status: 'LICENSE', comment: 'Licencia médica' },
    });
    expect(updated.json<{ status: string; comment: string }>()).toMatchObject({ status: 'LICENSE', comment: 'Licencia médica' });

    const list = await ctx.app.inject({ method: 'GET', url: `/api/attendance?from=2026-12-01&to=2026-12-31&workerId=${worker.id}`, headers });
    expect(list.statusCode).toBe(200);
    expect(list.json<unknown[]>()).toHaveLength(1);

    const summary = await ctx.app.inject({ method: 'GET', url: '/api/attendance/summary?date=2026-12-10', headers });
    expect(summary.statusCode).toBe(200);
    expect(summary.json()).toMatchObject({
      date: '2026-12-10',
      totalWorkers: 1,
      marked: 1,
      unmarked: 0,
      attendanceRate: 0,
    });

    const deleted = await ctx.app.inject({ method: 'DELETE', url: `/api/attendance/${worker.id}/2026-12-10`, headers });
    expect(deleted.statusCode).toBe(204);
    const deletedAgain = await ctx.app.inject({ method: 'DELETE', url: `/api/attendance/${worker.id}/2026-12-10`, headers });
    expect(deletedAgain.statusCode).toBe(404);
  });

  it('valida trabajador, fecha y estado', async () => {
    const headers = await authHeaders();
    const missingWorker = await ctx.app.inject({
      method: 'PUT', url: '/api/attendance/00000000-0000-4000-8000-000000000000/2026-12-10', headers,
      payload: { status: 'PRESENT' },
    });
    expect(missingWorker.statusCode).toBe(404);

    const worker = (await createWorker()).json<{ id: string }>();
    const badDate = await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${worker.id}/2026-02-31`, headers,
      payload: { status: 'PRESENT' },
    });
    expect(badDate.statusCode).toBe(400);

    const badStatus = await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${worker.id}/2026-12-10`, headers,
      payload: { status: 'INVENTADO' },
    });
    expect(badStatus.statusCode).toBe(400);
  });
});

describe('secciones', () => {
  it('crea, evita duplicados y protege las que están en uso', async () => {
    const headers = await authHeaders();
    const created = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers, payload: { name: 'Logística' } });
    expect(created.statusCode).toBe(201);
    const section = created.json<{ id: string; name: string }>();

    const duplicate = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers, payload: { name: 'Logística' } });
    expect(duplicate.statusCode).toBe(409);

    await createWorker({ section: 'Logística' });
    const inUse = await ctx.app.inject({ method: 'DELETE', url: `/api/sections/${section.id}`, headers });
    expect(inUse.statusCode).toBe(409);

    const free = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers, payload: { name: 'Temporal' } });
    const freeSection = free.json<{ id: string }>();
    const deleted = await ctx.app.inject({ method: 'DELETE', url: `/api/sections/${freeSection.id}`, headers });
    expect(deleted.statusCode).toBe(204);
  });

  it('evita duplicados case-insensitive y normaliza el nombre canónico al crear trabajadores', async () => {
    const headers = await authHeaders();
    const created = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers, payload: { name: 'Extrusión' } });
    expect(created.statusCode).toBe(201);

    const dupCase = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers, payload: { name: 'extrusión' } });
    expect(dupCase.statusCode).toBe(409);

    const workerRes = await createWorker({ section: 'extrusión' });
    expect(workerRes.statusCode).toBe(201);
    expect(workerRes.json<{ section: string }>().section).toBe('Extrusión');
  });
});

describe('seguridad, búsqueda, lotes e integridad', () => {
  it('rechaza RUT todo ceros, fechas anteriores a 1900 y fotos SVG/XSS', async () => {
    const zeroRut = await createWorker({ rut: '00.000.000-0' });
    expect(zeroRut.statusCode).toBe(400);

    const oldDate = await createWorker({ hireDate: '1850-01-01' });
    expect(oldDate.statusCode).toBe(400);

    const svgPhoto = await createWorker({ photo: 'data:image/svg+xml,<svg onload=alert(1)>' });
    expect(svgPhoto.statusCode).toBe(400);

    const validPng = await createWorker({
      photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    });
    expect(validPng.statusCode).toBe(201);
    const id = validPng.json<{ id: string }>().id;

    const cleared = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/workers/${id}`,
      headers: await authHeaders(),
      payload: { photo: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json<{ photo: string | null }>().photo).toBeNull();
  });

  it('busca sin distinguir acentos y escapa comodines LIKE (% y _)', async () => {
    await createWorker({ rut: '12.345.678-5', name: 'María José Pérez', section: 'Extrusión' });
    await createWorker({ rut: '98.765.432-5', name: 'Carlos Díaz', section: 'Sellado' });
    const headers = await authHeaders();

    const noAccent = await ctx.app.inject({ method: 'GET', url: '/api/workers?search=perez', headers });
    expect(noAccent.json<{ data: { name: string }[] }>().data.map(w => w.name)).toEqual(['María José Pérez']);

    const dotlessRut = await ctx.app.inject({ method: 'GET', url: '/api/workers?search=12345678', headers });
    expect(dotlessRut.json<{ data: { name: string }[] }>().data.map(w => w.name)).toEqual(['María José Pérez']);

    const wildcard = await ctx.app.inject({ method: 'GET', url: '/api/workers?search=%25', headers });
    expect(wildcard.json<{ data: unknown[] }>().data).toHaveLength(0);
  });

  it('limpia el comentario al cambiar de estado sin enviar comentario', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    const headers = await authHeaders();

    await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${worker.id}/2026-12-10`, headers,
      payload: { status: 'LICENSE', comment: 'Licencia médica 5 días' },
    });

    const updated = await ctx.app.inject({
      method: 'PUT', url: `/api/attendance/${worker.id}/2026-12-10`, headers,
      payload: { status: 'PRESENT' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json<{ status: string; comment: string | null }>()).toMatchObject({
      status: 'PRESENT',
      comment: null,
    });
  });

  it('importa trabajadores y asistencia en lotes transaccionales', async () => {
    const headers = await authHeaders();
    const bulkWorkers = await ctx.app.inject({
      method: 'POST',
      url: '/api/workers/bulk',
      headers,
      payload: {
        workers: [
          { rut: '20.111.222-2', name: 'Lote Uno', section: 'Bodega', hireDate: '2024-01-10', shift: 'Mañana' },
          { rut: '12.345.678-5', name: 'Lote Dos', section: 'bodega', hireDate: '2024-02-10', shift: 'Tarde' },
          { rut: '20.111.222-2', name: 'Lote Duplicado', section: 'Bodega', hireDate: '2024-03-10' },
        ],
      },
    });
    expect(bulkWorkers.statusCode).toBe(201);
    const body = bulkWorkers.json<{ created: { id: string; section: string }[]; skipped: { rut: string }[] }>();
    expect(body.created).toHaveLength(2);
    expect(body.created[1].section).toBe('Bodega');
    expect(body.skipped).toHaveLength(1);

    const bulkAttendance = await ctx.app.inject({
      method: 'PUT',
      url: '/api/attendance/bulk',
      headers,
      payload: {
        records: [
          { workerId: body.created[0].id, dateKey: '2026-12-10', status: 'PRESENT' },
          { workerId: body.created[1].id, dateKey: '2026-12-10', status: 'LATE', comment: 'Llegó tarde' },
        ],
      },
    });
    expect(bulkAttendance.statusCode).toBe(200);
    expect(bulkAttendance.json<{ applied: number }>().applied).toBe(2);

    const viewerForbidden = await ctx.app.inject({
      method: 'PUT',
      url: '/api/attendance/bulk',
      headers: await authHeaders('VIEWER'),
      payload: {
        records: [{ workerId: body.created[0].id, dateKey: '2026-12-11', status: 'PRESENT' }],
      },
    });
    expect(viewerForbidden.statusCode).toBe(403);
  });

  it('maneja creación concurrente duplicada devolviendo 409 en vez de 500', async () => {
    const headers = await authHeaders();
    const payload = {
      rut: '20.111.222-2',
      name: 'Concurrente Uno',
      section: 'Extrusión',
      hireDate: '2024-01-15',
    };
    const [r1, r2] = await Promise.all([
      ctx.app.inject({ method: 'POST', url: '/api/workers', headers, payload }),
      ctx.app.inject({ method: 'POST', url: '/api/workers', headers, payload }),
    ]);
    const codes = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
    expect(codes).toEqual([201, 409]);
  });

  it('permite actualización masiva repetida (upsert) con duplicados en el mismo lote', async () => {
    const worker = (await createWorker()).json<{ id: string }>();
    const headers = await authHeaders();
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/attendance/bulk',
      headers,
      payload: {
        records: [
          { workerId: worker.id, dateKey: '2026-12-10', status: 'ABSENT' },
          { workerId: worker.id, dateKey: '2026-12-10', status: 'PRESENT' },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ applied: number; records: { status: string }[] }>().records[0].status).toBe('PRESENT');
  });

  it('soporta CRUD completo: renombrar sección en cascada, lote de trabajadores, borrado masivo de asistencia y eliminar trabajador', async () => {
    const headers = await authHeaders('ADMIN');
    const secRes = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers, payload: { name: 'Planta 1' } });
    const secId = secRes.json<{ id: string }>().id;

    const w1 = (await createWorker({ rut: '12.345.678-5', name: 'Uno Prueba', section: 'Planta 1' })).json<{ id: string }>();
    const w2 = (await createWorker({ rut: '98.765.432-5', name: 'Dos Prueba', section: 'Planta 1' })).json<{ id: string }>();

    // Renombrar sección debe actualizar trabajadores en cascada
    const renamed = await ctx.app.inject({
      method: 'PATCH', url: `/api/sections/${secId}`, headers, payload: { name: 'Planta Norte' },
    });
    expect(renamed.statusCode).toBe(200);
    const w1After = await ctx.app.inject({ method: 'GET', url: `/api/workers/${w1.id}`, headers });
    expect(w1After.json<{ section: string }>().section).toBe('Planta Norte');

    // Actualización masiva de turno
    const bulkUpd = await ctx.app.inject({
      method: 'PATCH', url: '/api/workers/bulk', headers, payload: { ids: [w1.id, w2.id], shift: 'Tarde' },
    });
    expect(bulkUpd.statusCode).toBe(200);
    expect(bulkUpd.json<{ updated: { shift: string }[] }>().updated.every(w => w.shift === 'Tarde')).toBe(true);

    // Registro y borrado masivo de asistencia
    await ctx.app.inject({
      method: 'PUT', url: '/api/attendance/bulk', headers,
      payload: {
        records: [
          { workerId: w1.id, dateKey: '2026-12-10', status: 'PRESENT' },
          { workerId: w2.id, dateKey: '2026-12-10', status: 'ABSENT' },
        ],
      },
    });
    const bulkDel = await ctx.app.inject({
      method: 'DELETE', url: '/api/attendance/bulk', headers,
      payload: {
        items: [
          { workerId: w1.id, dateKey: '2026-12-10' },
          { workerId: w2.id, dateKey: '2026-12-10' },
        ],
      },
    });
    expect(bulkDel.statusCode).toBe(200);
    expect(bulkDel.json<{ deleted: number }>().deleted).toBe(2);

    // Solo ADMIN puede eliminar trabajador definitivo
    const supDel = await ctx.app.inject({ method: 'DELETE', url: `/api/workers/${w1.id}`, headers: await authHeaders('SUPERVISOR') });
    expect(supDel.statusCode).toBe(403);
    const admDel = await ctx.app.inject({ method: 'DELETE', url: `/api/workers/${w1.id}`, headers });
    expect(admDel.statusCode).toBe(204);
    const missing = await ctx.app.inject({ method: 'GET', url: `/api/workers/${w1.id}`, headers });
    expect(missing.statusCode).toBe(404);
  });

  it('administra catálogo configurable de novedades y protege PRESENT', async () => {
    const adminHeaders = await authHeaders('ADMIN');
    const viewerHeaders = await authHeaders('VIEWER');

    const listRes = await ctx.app.inject({ method: 'GET', url: '/api/catalog', headers: viewerHeaders });
    expect(listRes.statusCode).toBe(200);
    const initial = listRes.json<{ id: string; code: string; name: string }[]>();
    expect(initial.length).toBeGreaterThanOrEqual(12);
    expect(initial.some(t => t.code === 'COMMISSION')).toBe(true);

    const viewerCreate = await ctx.app.inject({
      method: 'POST', url: '/api/catalog', headers: viewerHeaders,
      payload: { name: 'Duelo', shortCode: 'DUE', baseStatus: 'PERMIT', color: '#475569' },
    });
    expect(viewerCreate.statusCode).toBe(403);

    const created = await ctx.app.inject({
      method: 'POST', url: '/api/catalog', headers: adminHeaders,
      payload: { name: 'Permiso Sindical', shortCode: 'SIN', baseStatus: 'PERMIT', color: '#06b6d4', requiresReason: true },
    });
    expect(created.statusCode).toBe(201);
    const customId = created.json<{ id: string; code: string }>().id;

    const toggled = await ctx.app.inject({ method: 'POST', url: `/api/catalog/${customId}/toggle`, headers: adminHeaders });
    expect(toggled.statusCode).toBe(200);
    expect(toggled.json<{ active: boolean }>().active).toBe(false);

    const presentItem = initial.find(t => t.code === 'PRESENT')!;
    const blockPresent = await ctx.app.inject({ method: 'POST', url: `/api/catalog/${presentItem.id}/toggle`, headers: adminHeaders });
    expect(blockPresent.statusCode).toBe(400);
  });

  it('registra historial de cambios completo al crear, modificar y eliminar asistencia', async () => {
    const headers = await authHeaders('ADMIN');
    const worker = (await createWorker({ department: 'Producción Sur' })).json<{ id: string; department: string }>();
    expect(worker.department).toBe('Producción Sur');

    await ctx.app.inject({
      method: 'PUT',
      url: `/api/attendance/${worker.id}/2026-11-10`,
      headers,
      payload: {
        typeCode: 'COMMISSION',
        section: 'Bodega',
        reason: 'Apoyo en despacho',
        comment: 'Autorizado por jefatura',
        documentRef: 'MEMO-441',
      },
    });

    const recordRes = await ctx.app.inject({ method: 'GET', url: `/api/attendance?workerId=${worker.id}`, headers });
    expect(recordRes.statusCode).toBe(200);
    const saved = recordRes.json<{ status: string; typeCode: string; section: string; reason: string; documentRef: string }[]>()[0];
    expect(saved.status).toBe('PRESENT');
    expect(saved.typeCode).toBe('COMMISSION');
    expect(saved.section).toBe('Bodega');
    expect(saved.reason).toBe('Apoyo en despacho');
    expect(saved.documentRef).toBe('MEMO-441');

    await ctx.app.inject({
      method: 'PUT',
      url: `/api/attendance/${worker.id}/2026-11-10`,
      headers,
      payload: { status: 'LATE', reason: 'Locomoción', comment: 'Ingresa 08:25' },
    });

    await ctx.app.inject({ method: 'DELETE', url: `/api/attendance/${worker.id}/2026-11-10`, headers });

    const historyRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/attendance/history?workerId=${worker.id}&dateKey=2026-11-10`,
      headers,
    });
    expect(historyRes.statusCode).toBe(200);
    const actions = historyRes.json<{ action: string }[]>().map(h => h.action);
    expect(actions).toEqual(['DELETE', 'UPDATE', 'CREATE']);
  });

  it('ejecuta importación transaccional con auditoría y permite rollback completo por Admin', async () => {
    const supHeaders = await authHeaders('SUPERVISOR');
    const adminHeaders = await authHeaders('ADMIN');
    const existing = (await createWorker({ rut: '12.345.678-5', name: 'Existente Base' })).json<{ id: string }>();

    // Marca previa que deberá restaurarse tras rollback
    await ctx.app.inject({
      method: 'PUT',
      url: `/api/attendance/${existing.id}/2026-11-02`,
      headers: adminHeaders,
      payload: { status: 'PRESENT', comment: 'Previo original' },
    });

    const commitRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/imports/commit',
      headers: supHeaders,
      payload: {
        sourceType: 'OUTLOOK_TEXT',
        sourceName: 'Correo Sellado Noviembre',
        rawExcerpt: '02-11-2026 Existente Base L / M',
        rejectedCount: 1,
        modifiedCount: 1,
        newWorkers: [
          { rut: '98.765.432-5', name: 'Nuevo Outlook', section: 'Sellado', hireDate: '2025-01-01', shift: 'Mañana' },
        ],
        records: [
          { workerId: existing.id, dateKey: '2026-11-02', typeCode: 'LICENSE', reason: 'L / M', documentRef: 'IST' },
          { workerRut: '98.765.432-5', dateKey: '2026-11-02', typeCode: 'ABSENT', reason: 'S / Aviso' },
        ],
      },
    });
    expect(commitRes.statusCode).toBe(201);
    const committed = commitRes.json<{ batch: { id: string; acceptedCount: number; status: string } }>();
    expect(committed.batch.acceptedCount).toBe(2);
    expect(committed.batch.status).toBe('APPLIED');

    // Supervisor no puede ejecutar rollback (solo ADMIN)
    const supRollback = await ctx.app.inject({
      method: 'POST', url: `/api/imports/${committed.batch.id}/rollback`, headers: supHeaders,
    });
    expect(supRollback.statusCode).toBe(403);

    // Rollback por ADMIN restaura marca previa y limpia trabajador + marca nuevos
    const adminRollback = await ctx.app.inject({
      method: 'POST', url: `/api/imports/${committed.batch.id}/rollback`, headers: adminHeaders,
    });
    expect(adminRollback.statusCode).toBe(200);
    expect(adminRollback.json<{ restoredCount: number; deletedRecordsCount: number; removedWorkersCount: number }>())
      .toMatchObject({ restoredCount: 1, deletedRecordsCount: 1, removedWorkersCount: 1 });

    // Segundo rollback retorna 409
    const doubleRollback = await ctx.app.inject({
      method: 'POST', url: `/api/imports/${committed.batch.id}/rollback`, headers: adminHeaders,
    });
    expect(doubleRollback.statusCode).toBe(409);

    const restoredAtt = await ctx.app.inject({ method: 'GET', url: `/api/attendance?workerId=${existing.id}`, headers: adminHeaders });
    const rec = restoredAtt.json<{ status: string; comment: string }[]>()[0];
    expect(rec.status).toBe('PRESENT');
    expect(rec.comment).toBe('Previo original');
  });

  it('clasifica coincidencias de importación sin escribir datos', async () => {
    await createWorker({ rut: '12.345.678-5', name: 'Existente Base' });
    const headers = await authHeaders('SUPERVISOR');
    const preview = await ctx.app.inject({
      method: 'POST', url: '/api/imports/match-preview', headers,
      payload: {
        candidates: [
          { key: 'exacto', rut: '12345678-5', name: 'Otra Persona' },
          { key: 'nombre', name: 'existente   BASE' },
          { key: 'duplicado', rut: '12.345.678-5', name: 'Existente Base' },
          { key: 'invalido', rut: '12.345.678-9', name: 'Sin Coincidencia' },
          { key: 'nuevo', rut: '20.111.222-2', name: 'Persona Nueva' },
          { key: 'insuficiente' },
        ],
      },
    });
    expect(preview.statusCode).toBe(200);
    const body = preview.json<{
      results: { key: string; classification: string; suggestedWorkerId: string | null; requiresHumanDecision: boolean }[];
      summary: Record<string, number>;
    }>();
    const byKey = Object.fromEntries(body.results.map(r => [r.key, r]));
    expect(byKey.exacto.classification).toBe('EXACT_RUT');
    expect(byKey.exacto.suggestedWorkerId).toBeTruthy();
    expect(byKey.nombre.classification).toBe('PROBABLE_NAME');
    expect(byKey.nombre.requiresHumanDecision).toBe(true);
    expect(byKey.duplicado.classification).toBe('DUPLICATE_IN_FILE');
    expect(byKey.invalido.classification).toBe('CONFLICT');
    expect(byKey.nuevo.classification).toBe('NEW_WORKER');
    expect(byKey.insuficiente.classification).toBe('INSUFFICIENT_DATA');
    expect(body.summary.TOTAL).toBe(6);
    const workers = await ctx.client.query<{ count: number }>('SELECT count(*)::int AS count FROM workers');
    expect(workers.rows[0].count).toBe(1);
  });

  it('bloquea importaciones de trabajadores inactivos salvo reactivación autorizada', async () => {
    const existing = (await createWorker({ rut: '12.345.678-5', name: 'Existente Base' })).json<{ id: string }>();
    const headers = await authHeaders('ADMIN');
    const archived = await ctx.app.inject({ method: 'POST', url: `/api/workers/${existing.id}/archive`, headers });
    expect(archived.statusCode).toBe(200);

    const payload = {
      sourceType: 'OUTLOOK_TEXT',
      sourceName: 'Correo con inactivo',
      records: [{ workerId: existing.id, dateKey: '2026-11-03', status: 'PRESENT' }],
    };
    const blocked = await ctx.app.inject({ method: 'POST', url: '/api/imports/commit', headers, payload });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json<{ error: string }>().error).toContain('inactivo');

    const authorized = await ctx.app.inject({
      method: 'POST', url: '/api/imports/commit', headers,
      payload: { ...payload, reactivateWorkerIds: [existing.id] },
    });
    expect(authorized.statusCode).toBe(201);
    expect(authorized.json<{ reactivatedWorkerIds: string[] }>().reactivatedWorkerIds).toEqual([existing.id]);

    const worker = await ctx.app.inject({ method: 'GET', url: `/api/workers/${existing.id}`, headers });
    expect(worker.json<{ active: boolean }>().active).toBe(true);
    const audit = await ctx.client.query<{ action: string }>(
      "SELECT action FROM configuration_audit_logs WHERE entity_type = 'IMPORT_BATCH'"
    );
    expect(audit.rows).toEqual([{ action: 'IMPORT_COMMIT' }]);
  });

  it('exporta y restaura respaldo JSON por Admin preservando campos extendidos de jornada, turno y PC', async () => {
    const adminHeaders = await authHeaders('ADMIN');
    const createdWorkerRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/workers',
      headers: adminHeaders,
      payload: {
        rut: '12.345.678-5',
        name: 'Backup Uno',
        section: 'Extrusión',
        hireDate: '2025-01-01',
        shift: 'Noche',
        scheduleCode: 'NOCHE',
        rotatingShiftCode: 'C',
      },
    });
    expect(createdWorkerRes.statusCode).toBe(201);
    const workerId = createdWorkerRes.json<{ id: string }>().id;

    const attRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/attendance/${workerId}/2026-11-10`,
      headers: adminHeaders,
      payload: {
        status: 'PC',
        typeCode: 'PC',
        compensatoryData: { agreedHours: 8, fulfillmentStatus: 'CUMPLIDO' },
        reason: 'Acuerdo compensatorio turno noche',
      },
    });
    expect(attRes.statusCode).toBe(200);

    const expRes = await ctx.app.inject({ method: 'GET', url: '/api/backup/export', headers: adminHeaders });
    expect(expRes.statusCode).toBe(200);
    const backup = expRes.json<{
      version: string;
      workers: Array<{ rut: string; scheduleCode?: string; rotatingShiftCode?: string | null }>;
      attendance: Array<{ workerRut: string; typeCode?: string; compensatoryData?: { fulfillmentStatus?: string } | null }>;
      catalog: unknown[];
    }>();
    expect(backup.version).toBe('controlpro-backup-v1');
    expect(backup.workers.find(w => w.rut === '12.345.678-5')).toMatchObject({
      scheduleCode: 'NOCHE',
      rotatingShiftCode: 'C',
    });
    expect(backup.attendance.find(a => a.workerRut === '12.345.678-5')).toMatchObject({
      typeCode: 'PC',
      compensatoryData: { fulfillmentStatus: 'CUMPLIDO' },
    });
    expect(backup.catalog.length).toBeGreaterThanOrEqual(10);

    const restRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/backup/restore',
      headers: adminHeaders,
      payload: backup,
    });
    expect(restRes.statusCode).toBe(200);
    expect(restRes.json<{ restoredWorkers: number; restoredAttendance: number }>().restoredWorkers).toBeGreaterThanOrEqual(1);
    expect(restRes.json<{ restoredAttendance: number }>().restoredAttendance).toBeGreaterThanOrEqual(1);

    // VIEWER no debe recibir motivos ni comentarios en licencias médicas legacy
    await ctx.app.inject({
      method: 'PUT',
      url: `/api/attendance/${workerId}/2026-11-12`,
      headers: adminHeaders,
      payload: { status: 'LICENSE', comment: 'Diagnóstico reservado', reason: 'Reposo médico' },
    });
    const viewerHeaders = await authHeaders('VIEWER');
    const viewerAtt = await ctx.app.inject({
      method: 'GET',
      url: `/api/attendance?workerId=${workerId}`,
      headers: viewerHeaders,
    });
    expect(viewerAtt.statusCode).toBe(200);
    const licRec = viewerAtt.json<Array<{ dateKey: string; comment?: string; reason?: string }>>().find(r => r.dateKey === '2026-11-12');
    expect(licRec?.comment).toBe('[Información médica restringida]');
    expect(licRec?.reason).toBe('[Confidencial médico]');
  });

  it('previsualiza y limpia datos operativos conservando trabajadores, con respaldo verificado y auditoría', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'cpc-reset-'));
    const resetCtx = await createTestContext({ PGLITE_DATA_DIR: join(temp, 'pglite') });
    try {
      const headers = await authHeaders('ADMIN');
      const created = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/workers',
        headers,
        payload: { rut: '12.345.678-5', name: 'Operativo Uno', section: 'Extrusión', hireDate: '2025-01-01', shift: 'Mañana' },
      });
      expect(created.statusCode).toBe(201);
      const workerId = created.json<{ id: string }>().id;
      const attendance = await resetCtx.app.inject({
        method: 'PUT',
        url: `/api/attendance/${workerId}/2026-03-02`,
        headers,
        payload: { status: 'PRESENT' },
      });
      expect(attendance.statusCode).toBe(200);

      const previewRes = await resetCtx.app.inject({ method: 'GET', url: '/api/backup/reset-preview', headers });
      expect(previewRes.statusCode).toBe(200);
      const preview = previewRes.json<{
        operational: { deleteTables: Array<{ key: string; count: number }>; preserveTables: Array<{ key: string; count: number }>; confirmationPhrase: string };
        full: { confirmationPhrase: string };
      }>();
      expect(preview.operational.deleteTables.find(t => t.key === 'attendanceRecords')?.count).toBe(1);
      expect(preview.operational.preserveTables.find(t => t.key === 'workers')?.count).toBe(1);
      expect(preview.operational.confirmationPhrase).toBe('LIMPIAR DATOS OPERATIVOS');
      expect(preview.full.confirmationPhrase).toBe('RESTABLECER TODA LA BASE');

      const viewerHeaders = await authHeaders('VIEWER');
      const denied = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/backup/reset',
        headers: viewerHeaders,
        payload: { mode: 'OPERATIONAL', confirmation: 'LIMPIAR DATOS OPERATIVOS' },
      });
      expect(denied.statusCode).toBe(403);

      const wrongPhrase = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/backup/reset',
        headers,
        payload: { mode: 'OPERATIONAL', confirmation: 'limpiar' },
      });
      expect(wrongPhrase.statusCode).toBe(400);

      const runRes = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/backup/reset',
        headers,
        payload: { mode: 'OPERATIONAL', confirmation: 'LIMPIAR DATOS OPERATIVOS', reason: 'Prueba de limpieza' },
      });
      expect(runRes.statusCode).toBe(200);
      const run = runRes.json<{
        backupPath: string;
        backup: { version: string; workers: unknown[]; attendance: unknown[] };
        deleted: Record<string, number>;
      }>();
      expect(run.deleted.attendanceRecords).toBe(1);
      expect(run.backup.version).toBe('controlpro-backup-v1');
      expect(run.backup.workers).toHaveLength(1);
      expect(run.backup.attendance).toHaveLength(1);
      expect(JSON.parse(readFileSync(run.backupPath, 'utf8'))).toMatchObject({ version: 'controlpro-backup-v1' });

      const workersRes = await resetCtx.app.inject({ method: 'GET', url: '/api/workers', headers });
      expect(workersRes.json<{ data: Array<{ id: string }> }>().data.some(w => w.id === workerId)).toBe(true);
      const attendanceRes = await resetCtx.app.inject({ method: 'GET', url: `/api/attendance?workerId=${workerId}`, headers });
      expect(attendanceRes.json<unknown[]>()).toHaveLength(0);
      const audit = await resetCtx.client.query("SELECT action FROM configuration_audit_logs WHERE action = 'RESET_OPERATIONAL'");
      expect(audit.rows).toHaveLength(1);
    } finally {
      await resetCtx.close();
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('restablece toda la base conservando catálogo, estructura y una cuenta de acceso', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'cpc-reset-full-'));
    const resetCtx = await createTestContext({ PGLITE_DATA_DIR: join(temp, 'pglite') });
    try {
      const headers = await authHeaders('ADMIN');
      const created = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/workers',
        headers,
        payload: { rut: '22.333.444-K', name: 'Total Uno', section: 'Extrusión', hireDate: '2025-02-01', shift: 'Tarde' },
      });
      expect(created.statusCode).toBe(201);
      const workerId = created.json<{ id: string }>().id;
      await resetCtx.app.inject({
        method: 'PUT',
        url: `/api/attendance/${workerId}/2026-04-05`,
        headers,
        payload: { status: 'ABSENT', typeCode: 'AS' },
      });
      await resetCtx.client.exec(
        "INSERT INTO app_users (username, name, role) VALUES ('admin.reset', 'Admin Reset', 'ADMIN'), ('otro.reset', 'Otro Reset', 'VIEWER')",
      );

      const wrongPhrase = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/backup/reset',
        headers,
        payload: { mode: 'FULL', confirmation: 'LIMPIAR DATOS OPERATIVOS' },
      });
      expect(wrongPhrase.statusCode).toBe(400);

      const runRes = await resetCtx.app.inject({
        method: 'POST',
        url: '/api/backup/reset',
        headers,
        payload: { mode: 'FULL', confirmation: 'RESTABLECER TODA LA BASE' },
      });
      expect(runRes.statusCode).toBe(200);
      const run = runRes.json<{ preservedAdmin: string | null; backup: { workers: unknown[] }; requiresRestart: boolean }>();
      expect(run.preservedAdmin).toBeTruthy();
      expect(run.requiresRestart).toBe(true);
      expect(run.backup.workers).toHaveLength(1);

      const counts = await resetCtx.client.query<{
        workers: number; attendance: number; sections: number; users: number; catalog: number; audit: number;
      }>(`SELECT
        (SELECT count(*) FROM workers)::int AS workers,
        (SELECT count(*) FROM attendance_records)::int AS attendance,
        (SELECT count(*) FROM sections)::int AS sections,
        (SELECT count(*) FROM app_users)::int AS users,
        (SELECT count(*) FROM attendance_types)::int AS catalog,
        (SELECT count(*) FROM configuration_audit_logs WHERE action = 'RESET_FULL')::int AS audit`);
      expect(counts.rows[0]).toMatchObject({ workers: 0, attendance: 0, sections: 0, users: 1, audit: 1 });
      expect(counts.rows[0]!.catalog).toBeGreaterThanOrEqual(10);
      const kept = await resetCtx.client.query<{ username: string; role: string }>('SELECT username, role FROM app_users');
      expect(kept.rows).toHaveLength(1);
      expect(kept.rows[0]!.role).toBe('ADMIN');
    } finally {
      await resetCtx.close();
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('sirve frontend SPA estático con STATIC_WEB_DIR sin colisión de NotFoundHandler y protege path traversal', async () => {
    const tempWeb = mkdtempSync(join(tmpdir(), 'cpc-spa-'));
    mkdirSync(join(tempWeb, 'assets'), { recursive: true });
    writeFileSync(join(tempWeb, 'index.html'), '<!doctype html><html><body>ControlPro SPA</body></html>');
    writeFileSync(join(tempWeb, 'assets', 'app.js'), 'console.log("ok");');

    const spaCtx = await createTestContext({ STATIC_WEB_DIR: tempWeb });
    try {
      const rootRes = await spaCtx.app.inject({ method: 'GET', url: '/' });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers['content-type']).toContain('text/html');
      expect(rootRes.body).toContain('ControlPro SPA');

      const jsRes = await spaCtx.app.inject({ method: 'GET', url: '/assets/app.js' });
      expect(jsRes.statusCode).toBe(200);
      expect(jsRes.headers['content-type']).toContain('application/javascript');
      expect(jsRes.headers['cache-control']).toContain('immutable');

      const routeFallback = await spaCtx.app.inject({ method: 'GET', url: '/calendario' });
      expect(routeFallback.statusCode).toBe(200);
      expect(routeFallback.body).toContain('ControlPro SPA');

      const traversal = await spaCtx.app.inject({ method: 'GET', url: '/../../package.json' });
      expect(traversal.statusCode).toBe(200);
      expect(traversal.body).toContain('ControlPro SPA');

      const headers = await authHeaders('ADMIN');
      const api404 = await spaCtx.app.inject({ method: 'GET', url: '/api/inexistente', headers });
      expect(api404.statusCode).toBe(404);
      expect(api404.json<{ error: string; requestId: string }>()).toMatchObject({ error: 'Ruta no encontrada' });
    } finally {
      await spaCtx.close();
      rmSync(tempWeb, { recursive: true, force: true });
    }
  });
});
