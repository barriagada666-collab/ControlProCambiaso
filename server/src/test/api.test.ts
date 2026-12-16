import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authHeaders, createTestContext, type TestContext } from './helpers';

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
});
