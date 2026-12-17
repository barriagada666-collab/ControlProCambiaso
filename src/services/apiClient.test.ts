import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttendanceStatus, UserRole } from '../types/domain';
import {
  ApiClientError,
  bulkCreateWorkersApi,
  bulkDeleteAttendanceApi,
  bulkUpdateWorkersApi,
  bulkUpsertAttendanceApi,
  checkBackendHealth,
  deleteSectionApi,
  deleteWorkerApi,
  devLoginApi,
  parseWithSubqApi,
  recordExportAuditApi,
  renameSectionApi,
  upsertAttendanceApi,
} from './apiClient';

describe('apiClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checkBackendHealth devuelve true cuando /health responde ok y db up', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', db: 'up' }), { status: 200 })
    ));
    expect(await checkBackendHealth()).toBe(true);
  });

  it('checkBackendHealth devuelve false si falla o responde 503', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'error', db: 'down' }), { status: 503 })
    ));
    expect(await checkBackendHealth()).toBe(false);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')));
    expect(await checkBackendHealth()).toBe(false);
  });

  it('propaga ApiClientError con código HTTP y mensaje del servidor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Token inválido' }), { status: 401 })
    ));
    await expect(devLoginApi(UserRole.ADMIN)).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 401,
      message: 'Token inválido',
    });
  });

  it('fragmenta importaciones masivas en lotes para respetar límites de payload', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { workers?: unknown[]; records?: unknown[] };
      if (payload.workers) {
        return new Response(
          JSON.stringify({
            created: payload.workers.map((_, i) => ({
              id: `w-${i}`,
              rut: '12.345.678-5',
              name: 'Demo User',
              section: 'Bodega',
              jobTitle: '',
              hireDate: '2024-01-01',
              active: true,
              shift: 'Mañana',
            })),
          }),
          { status: 201 }
        );
      }
      return new Response(
        JSON.stringify({
          records: (payload.records ?? []).map((r: unknown) => ({
            ...(r as Record<string, unknown>),
            updatedAt: '2026-12-16T00:00:00.000Z',
          })),
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const manyWorkers = Array.from({ length: 1200 }, (_, i) => ({
      rut: '12.345.678-5',
      name: `Trabajador ${i}`,
      section: 'Bodega',
      jobTitle: 'Operador',
      hireDate: '2024-01-01',
      active: true,
      shift: 'Mañana' as const,
    }));
    const created = await bulkCreateWorkersApi('tok', manyWorkers);
    expect(created).toHaveLength(1200);
    expect(fetchMock).toHaveBeenCalledTimes(2); // lotes de 1000 + 200

    fetchMock.mockClear();
    const manyRecords = Array.from({ length: 2500 }, (_, i) => ({
      workerId: `w-${i}`,
      dateKey: '2026-12-10',
      status: AttendanceStatus.PRESENT,
    }));
    const saved = await bulkUpsertAttendanceApi('tok', manyRecords);
    expect(saved).toHaveLength(2500);
    expect(fetchMock).toHaveBeenCalledTimes(2); // lotes de 2000 + 500
  });

  it('envía comment omitido cuando está vacío al actualizar asistencia', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          workerId: 'w1',
          dateKey: '2026-12-10',
          status: 'PRESENT',
          comment: null,
          updatedAt: '2026-12-16T00:00:00.000Z',
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const rec = await upsertAttendanceApi('tok', 'w1', '2026-12-10', AttendanceStatus.PRESENT, '   ');
    expect(rec.comment).toBeUndefined();
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toEqual({ status: 'PRESENT' });
  });

  it('lanza ApiClientError status 0 cuando fetch falla por red', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    await expect(upsertAttendanceApi('tok', 'w1', '2026-12-10', AttendanceStatus.PRESENT)).rejects.toBeInstanceOf(
      ApiClientError
    );
  });

  it('ejecuta operaciones CRUD de secciones, trabajadores en lote y borrado masivo de asistencia', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/sections/sec-1') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ id: 'sec-1', name: 'Nueva' }), { status: 200 });
      }
      if (url.endsWith('/api/sections/sec-1') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/workers/w1') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/api/workers/bulk') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ updated: [] }), { status: 200 });
      }
      if (url.endsWith('/api/attendance/bulk') && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ deleted: 2 }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await renameSectionApi('tok', 'sec-1', 'Nueva')).toEqual({ id: 'sec-1', name: 'Nueva' });
    await deleteSectionApi('tok', 'sec-1');
    await deleteWorkerApi('tok', 'w1');
    expect(await bulkUpdateWorkersApi('tok', ['w1'], { shift: 'Tarde' })).toEqual([]);
    expect(
      await bulkDeleteAttendanceApi('tok', [
        { workerId: 'w1', dateKey: '2026-12-10' },
        { workerId: 'w2', dateKey: '2026-12-10' },
      ])
    ).toBe(2);
  });

  it('envía cabecera X-Request-Id para trazabilidad de extremo a extremo', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ updated: [] }), { status: 200, headers: { 'X-Request-Id': 'req-123' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    await bulkUpdateWorkersApi('tok', ['w1'], { active: true });
    const reqInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    const headers = reqInit?.headers as Record<string, string> | undefined;
    expect(headers?.['x-request-id']).toMatch(/^[0-9a-f-]{16,}$/i);
  });

  it('reenvía AbortSignal en parseWithSubqApi y recordExportAuditApi nunca bloquea en error de red', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(
      new Response(JSON.stringify({ engine: 'subq', model: 'subq-savant-1.4', latencyMs: 12, records: [], rawJson: {} }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      recordExportAuditApi('tok', { format: 'PDF', module: 'Informes', fileName: 'test.pdf', rowCount: 10 })
    ).resolves.toBeUndefined();

    const ac = new AbortController();
    await parseWithSubqApi('tok', { text: 'test', sourceType: 'OUTLOOK_TEXT', sourceName: 'Demo' }, ac.signal);
    const secondCallInit = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
    expect(secondCallInit?.signal).toBeDefined();
  });
});
