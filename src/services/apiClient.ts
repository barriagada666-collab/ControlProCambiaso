import { APP_CONFIG } from '../config/appConfig';
import { AttendanceData, AttendanceRecord, AttendanceStatus, SectionItem, UserRole, Worker } from '../types/domain';
import { logEvent } from '../utils/logger';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

interface ApiWorkerDto {
  id: string;
  rut: string;
  name: string;
  section: string;
  jobTitle: string;
  hireDate: string;
  photo?: string | null;
  active: boolean;
  shift: 'Mañana' | 'Tarde';
}

interface ApiAttendanceDto {
  workerId: string;
  dateKey: string;
  status: AttendanceStatus;
  comment?: string | null;
  updatedAt: string | number;
  updatedBy?: string | null;
}

interface ApiSectionDto {
  id: string;
  name: string;
}

const apiUrl = (path: string): string => `${APP_CONFIG.apiBaseUrl}${path}`;

const requestJson = async <T>(
  path: string,
  options: RequestInit & { token?: string; timeoutMs?: number } = {}
): Promise<T> => {
  const { token, timeoutMs = 10_000, headers, ...init } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    const response = await fetch(apiUrl(path), {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(headers ?? {}),
      },
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const msg =
        parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `Error HTTP ${response.status}`;
      logEvent('warn', 'apiClient', path, msg, { status: response.status });
      throw new ApiClientError(response.status, msg);
    }

    const durationMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt) * 100) / 100;
    if (init.method && init.method !== 'GET') {
      logEvent('info', 'apiClient', `${init.method} ${path}`, 'OK', { durationMs });
    }
    return parsed as T;
  } catch (error) {
    if (error instanceof ApiClientError) throw error;
    const message = error instanceof Error && error.name === 'AbortError'
      ? 'La solicitud al servidor superó el tiempo límite.'
      : 'No fue posible conectar con el servidor.';
    logEvent('error', 'apiClient', path, message, { err: error });
    throw new ApiClientError(0, message);
  } finally {
    clearTimeout(timer);
  }
};

const toWorker = (dto: ApiWorkerDto): Worker => ({
  id: dto.id,
  rut: dto.rut,
  name: dto.name,
  section: dto.section,
  jobTitle: dto.jobTitle ?? '',
  hireDate: String(dto.hireDate).slice(0, 10),
  photo: dto.photo ?? undefined,
  active: dto.active,
  shift: dto.shift === 'Tarde' ? 'Tarde' : 'Mañana',
});

const toAttendanceRecord = (dto: ApiAttendanceDto): AttendanceRecord => ({
  dateKey: String(dto.dateKey).slice(0, 10),
  status: dto.status,
  comment: dto.comment ?? undefined,
  updatedAt: typeof dto.updatedAt === 'number' ? dto.updatedAt : new Date(dto.updatedAt).getTime() || Date.now(),
  updatedBy: dto.updatedBy ?? undefined,
});

export const checkBackendHealth = async (): Promise<boolean> => {
  try {
    const res = await requestJson<{ status?: string; db?: string }>('/health', { timeoutMs: 1200 });
    return res?.status === 'ok' && res?.db === 'up';
  } catch {
    return false;
  }
};

export const devLoginApi = async (role: UserRole): Promise<{ token: string; user: { id: string; username: string; role: UserRole } }> =>
  requestJson('/api/auth/dev-login', {
    method: 'POST',
    body: JSON.stringify({ role }),
  });

export const fetchInitialBackendData = async (token: string): Promise<{
  workers: Worker[];
  sections: string[];
  sectionItems: SectionItem[];
  attendance: AttendanceData;
}> => {
  const [sectionsList, firstWorkersPage, attendanceRows] = await Promise.all([
    requestJson<ApiSectionDto[]>('/api/sections', { token }),
    requestJson<{ data: ApiWorkerDto[]; pagination: { totalPages: number } }>('/api/workers?page=1&pageSize=200', { token }),
    requestJson<ApiAttendanceDto[]>('/api/attendance', { token }),
  ]);

  const allWorkers = [...firstWorkersPage.data];
  const totalPages = firstWorkersPage.pagination.totalPages;
  if (totalPages > 1) {
    const remaining = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) =>
        requestJson<{ data: ApiWorkerDto[] }>(`/api/workers?page=${i + 2}&pageSize=200`, { token })
      )
    );
    remaining.forEach(page => allWorkers.push(...page.data));
  }

  const attendance: AttendanceData = {};
  for (const row of attendanceRows) {
    const rec = toAttendanceRecord(row);
    if (!attendance[row.workerId]) attendance[row.workerId] = {};
    attendance[row.workerId][rec.dateKey] = rec;
  }

  return {
    workers: allWorkers.map(toWorker),
    sections: sectionsList.map(s => s.name),
    sectionItems: sectionsList.map(s => ({ id: s.id, name: s.name })),
    attendance,
  };
};

export const createWorkerApi = async (
  token: string,
  worker: Omit<Worker, 'id' | 'active'>
): Promise<Worker> => {
  const created = await requestJson<ApiWorkerDto>('/api/workers', {
    method: 'POST',
    token,
    body: JSON.stringify({
      rut: worker.rut,
      name: worker.name,
      section: worker.section,
      jobTitle: worker.jobTitle,
      hireDate: worker.hireDate,
      ...(worker.photo ? { photo: worker.photo } : {}),
      shift: worker.shift,
    }),
  });
  return toWorker(created);
};

const chunkArray = <T>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
};

export const bulkCreateWorkersApi = async (
  token: string,
  workers: Omit<Worker, 'id'>[]
): Promise<Worker[]> => {
  const createdAll: Worker[] = [];
  for (const batch of chunkArray(workers, 1000)) {
    const res = await requestJson<{ created: ApiWorkerDto[] }>('/api/workers/bulk', {
      method: 'POST',
      token,
      body: JSON.stringify({
        workers: batch.map(w => ({
          rut: w.rut,
          name: w.name,
          section: w.section,
          jobTitle: w.jobTitle,
          hireDate: w.hireDate,
          ...(w.photo ? { photo: w.photo } : {}),
          shift: w.shift || 'Mañana',
          active: w.active !== false,
        })),
      }),
    });
    createdAll.push(...res.created.map(toWorker));
  }
  return createdAll;
};

export const updateWorkerApi = async (token: string, worker: Worker): Promise<Worker> => {
  const updated = await requestJson<ApiWorkerDto>(`/api/workers/${worker.id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({
      rut: worker.rut,
      name: worker.name,
      section: worker.section,
      jobTitle: worker.jobTitle,
      hireDate: worker.hireDate,
      photo: worker.photo ?? null,
      shift: worker.shift,
    }),
  });
  return toWorker(updated);
};

export const toggleWorkerActiveApi = async (
  token: string,
  id: string,
  nextActive: boolean
): Promise<Worker> => {
  const updated = await requestJson<ApiWorkerDto>(`/api/workers/${id}/${nextActive ? 'restore' : 'archive'}`, {
    method: 'POST',
    token,
  });
  return toWorker(updated);
};

export const createSectionApi = async (token: string, name: string): Promise<SectionItem> => {
  const created = await requestJson<ApiSectionDto>('/api/sections', {
    method: 'POST',
    token,
    body: JSON.stringify({ name }),
  });
  return { id: created.id, name: created.name };
};

export const renameSectionApi = async (token: string, id: string, name: string): Promise<SectionItem> => {
  const updated = await requestJson<ApiSectionDto>(`/api/sections/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({ name }),
  });
  return { id: updated.id, name: updated.name };
};

export const deleteSectionApi = async (token: string, id: string): Promise<void> => {
  await requestJson<void>(`/api/sections/${id}`, {
    method: 'DELETE',
    token,
  });
};

export const deleteWorkerApi = async (token: string, id: string): Promise<void> => {
  await requestJson<void>(`/api/workers/${id}`, {
    method: 'DELETE',
    token,
  });
};

export const bulkUpdateWorkersApi = async (
  token: string,
  ids: string[],
  patch: { section?: string; shift?: 'Mañana' | 'Tarde'; active?: boolean }
): Promise<Worker[]> => {
  const updatedAll: Worker[] = [];
  for (const batch of chunkArray(ids, 500)) {
    const res = await requestJson<{ updated: ApiWorkerDto[] }>('/api/workers/bulk', {
      method: 'PATCH',
      token,
      body: JSON.stringify({ ids: batch, ...patch }),
    });
    updatedAll.push(...res.updated.map(toWorker));
  }
  return updatedAll;
};

export const bulkDeleteAttendanceApi = async (
  token: string,
  items: { workerId: string; dateKey: string }[]
): Promise<number> => {
  let deletedTotal = 0;
  for (const batch of chunkArray(items, 1000)) {
    const res = await requestJson<{ deleted: number }>('/api/attendance/bulk', {
      method: 'DELETE',
      token,
      body: JSON.stringify({ items: batch }),
    });
    deletedTotal += res.deleted;
  }
  return deletedTotal;
};

export const fetchSectionsApi = async (token: string): Promise<SectionItem[]> => {
  const list = await requestJson<ApiSectionDto[]>('/api/sections', { token });
  return list.map(s => ({ id: s.id, name: s.name }));
};

export const upsertAttendanceApi = async (
  token: string,
  workerId: string,
  dateKey: string,
  status: AttendanceStatus,
  comment?: string
): Promise<AttendanceRecord> => {
  const row = await requestJson<ApiAttendanceDto>(`/api/attendance/${workerId}/${dateKey}`, {
    method: 'PUT',
    token,
    body: JSON.stringify({
      status,
      ...(comment?.trim() ? { comment: comment.trim().slice(0, APP_CONFIG.limits.maxCommentLength) } : {}),
    }),
  });
  return toAttendanceRecord(row);
};

export const bulkUpsertAttendanceApi = async (
  token: string,
  records: { workerId: string; dateKey: string; status: AttendanceStatus; comment?: string }[]
): Promise<{ workerId: string; record: AttendanceRecord }[]> => {
  const savedAll: { workerId: string; record: AttendanceRecord }[] = [];
  for (const batch of chunkArray(records, 2000)) {
    const res = await requestJson<{ records: ApiAttendanceDto[] }>('/api/attendance/bulk', {
      method: 'PUT',
      token,
      body: JSON.stringify({
        records: batch.map(r => ({
          workerId: r.workerId,
          dateKey: r.dateKey,
          status: r.status,
          ...(r.comment?.trim() ? { comment: r.comment.trim().slice(0, APP_CONFIG.limits.maxCommentLength) } : {}),
        })),
      }),
    });
    for (const dto of res.records) {
      savedAll.push({ workerId: dto.workerId, record: toAttendanceRecord(dto) });
    }
  }
  return savedAll;
};

export const deleteAttendanceApi = async (
  token: string,
  workerId: string,
  dateKey: string
): Promise<void> => {
  await requestJson<void>(`/api/attendance/${workerId}/${dateKey}`, {
    method: 'DELETE',
    token,
  });
};
