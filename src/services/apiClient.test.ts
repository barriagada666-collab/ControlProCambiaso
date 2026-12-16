import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttendanceStatus, UserRole } from '../types/domain';
import {
  ApiClientError,
  bulkCreateWorkersApi,
  bulkUpsertAttendanceApi,
  checkBackendHealth,
  devLoginApi,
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
});
