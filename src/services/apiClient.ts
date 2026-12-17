import { APP_CONFIG } from '../config/appConfig';
import {
  AdminAuditSummary, AiConfigSummary, AppUserItem, AttendanceCatalogItem, AttendanceData,
  AttendanceHistoryEntry, AttendanceRecord, AttendanceStatus, ChileanHolidayItem, ChileanHolidayType,
  ImportBatchAudit, PlanningBootstrapPayload, RolePermissionsMap, RotatingShiftCode,
  ScheduleExceptionItem, SectionHolidayPolicy, SectionItem, SectionScheduleConfig,
  SectionShiftConfig, SubqParseResponse, SubqTestResult, SystemParameters, UserRole,
  WeeklyScheduleMatrix, Worker, WorkerAssignmentItem, WorkScheduleCode, WorkScheduleConfig,
} from '../types/domain';
import { createCorrelationId, logEvent } from '../utils/logger';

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
  department?: string;
  jobTitle: string;
  hireDate: string;
  photo?: string | null;
  active: boolean;
  shift: 'Mañana' | 'Tarde' | 'Noche';
  scheduleCode?: WorkScheduleCode;
  rotatingShiftCode?: RotatingShiftCode | null;
}

interface ApiAttendanceDto {
  workerId: string;
  dateKey: string;
  status: AttendanceStatus;
  typeCode?: string | null;
  originalCode?: string | null;
  periodEndDate?: string | null;
  section?: string | null;
  reason?: string | null;
  comment?: string | null;
  documentRef?: string | null;
  scheduleCode?: WorkScheduleCode | null;
  rotatingShiftCode?: RotatingShiftCode | null;
  scheduledStartTime?: string | null;
  scheduledEndTime?: string | null;
  scheduledMinutes?: number | null;
  workedMinutes?: number | null;
  actualStartTime?: string | null;
  actualEndTime?: string | null;
  lateMinutes?: number | null;
  earlyExitMinutes?: number | null;
  exitMode?: 'EARLY_EXIT' | 'TEMPORARY_EXIT' | null;
  crossesMidnight?: boolean;
  authorizedException?: boolean;
  authorizedBy?: string | null;
  notifiedBy?: string | null;
  notifiedAt?: string | null;
  isConfidentialMedical?: boolean;
  compensatoryData?: AttendanceRecord['compensatoryData'] | null;
  updatedAt: string | number;
  updatedBy?: string | null;
}

interface ApiSectionDto {
  id: string;
  name: string;
  color?: string;
}

const apiUrl = (path: string): string => `${APP_CONFIG.apiBaseUrl}${path}`;

const requestJson = async <T>(
  path: string,
  options: RequestInit & { token?: string; timeoutMs?: number } = {}
): Promise<T> => {
  const { token, timeoutMs = 10_000, headers, signal: externalSignal, ...init } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const requestId = createCorrelationId();

  try {
    const response = await fetch(apiUrl(path), {
      ...init,
      signal: controller.signal,
      headers: {
        'x-request-id': requestId,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(headers ?? {}),
      },
    });
    const serverReqId = response.headers.get('X-Request-Id') ?? requestId;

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
      const parsedObj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      const baseMsg =
        parsedObj && typeof parsedObj.error === 'string'
          ? parsedObj.error
          : `Error HTTP ${response.status}`;
      const details = parsedObj?.details && typeof parsedObj.details === 'object'
        ? (parsedObj.details as Record<string, unknown>)
        : null;
      const codeSuffix = details?.code && typeof details.code === 'string' ? ` [${details.code}]` : '';
      logEvent('warn', 'apiClient', path, baseMsg, { status: response.status, code: details?.code, requestId: serverReqId });
      throw new ApiClientError(response.status, `${baseMsg}${codeSuffix}`);
    }

    const durationMs = Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt) * 100) / 100;
    if (init.method && init.method !== 'GET') {
      logEvent('info', 'apiClient', `${init.method} ${path}`, 'OK', { durationMs, requestId: serverReqId });
    }
    return parsed as T;
  } catch (error) {
    if (error instanceof ApiClientError) throw error;
    if (externalSignal?.aborted) {
      throw new ApiClientError(499, 'Análisis cancelado por el usuario.');
    }
    const isTimeout =
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'));
    const message = isTimeout
      ? 'La solicitud al servidor superó el tiempo límite.'
      : 'No fue posible conectar con el servidor.';
    logEvent('error', 'apiClient', path, message, { err: error, requestId });
    throw new ApiClientError(0, message);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
};

const toWorker = (dto: ApiWorkerDto): Worker => {
  const shift: 'Mañana' | 'Tarde' | 'Noche' =
    dto.shift === 'Noche' ? 'Noche' : dto.shift === 'Tarde' ? 'Tarde' : 'Mañana';
  const scheduleCode: WorkScheduleCode =
    dto.scheduleCode ?? (shift === 'Noche' ? 'NOCHE' : shift === 'Tarde' ? 'TARDE' : 'MANANA');
  return {
    id: dto.id,
    rut: dto.rut,
    name: dto.name,
    section: dto.section,
    department: dto.department ?? '',
    jobTitle: dto.jobTitle ?? '',
    hireDate: String(dto.hireDate).slice(0, 10),
    photo: dto.photo ?? undefined,
    active: dto.active,
    shift,
    scheduleCode,
    rotatingShiftCode: dto.rotatingShiftCode ?? null,
  };
};

const toAttendanceRecord = (dto: ApiAttendanceDto): AttendanceRecord => ({
  dateKey: String(dto.dateKey).slice(0, 10),
  status: dto.status,
  typeCode: dto.typeCode ?? undefined,
  originalCode: dto.originalCode ?? undefined,
  periodEndDate: dto.periodEndDate ? String(dto.periodEndDate).slice(0, 10) : undefined,
  section: dto.section ?? undefined,
  reason: dto.reason ?? undefined,
  comment: dto.comment ?? undefined,
  documentRef: dto.documentRef ?? undefined,
  scheduleCode: dto.scheduleCode ?? undefined,
  rotatingShiftCode: dto.rotatingShiftCode ?? undefined,
  scheduledStartTime: dto.scheduledStartTime ?? undefined,
  scheduledEndTime: dto.scheduledEndTime ?? undefined,
  scheduledMinutes: dto.scheduledMinutes ?? undefined,
  workedMinutes: dto.workedMinutes ?? undefined,
  scheduledHours: dto.scheduledMinutes !== undefined && dto.scheduledMinutes !== null ? Math.round((dto.scheduledMinutes / 60) * 100) / 100 : undefined,
  workedHours: dto.workedMinutes !== undefined && dto.workedMinutes !== null ? Math.round((dto.workedMinutes / 60) * 100) / 100 : undefined,
  actualStartTime: dto.actualStartTime ?? undefined,
  actualEndTime: dto.actualEndTime ?? undefined,
  lateMinutes: dto.lateMinutes ?? undefined,
  earlyExitMinutes: dto.earlyExitMinutes ?? undefined,
  exitMode: dto.exitMode ?? undefined,
  crossesMidnight: dto.crossesMidnight ?? undefined,
  authorizedException: dto.authorizedException ?? undefined,
  authorizedBy: dto.authorizedBy ?? undefined,
  notifiedBy: dto.notifiedBy ?? undefined,
  notifiedAt: dto.notifiedAt ?? undefined,
  isConfidentialMedical: dto.isConfidentialMedical ?? undefined,
  compensatoryData: dto.compensatoryData ?? undefined,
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
  catalog: AttendanceCatalogItem[];
  attendance: AttendanceData;
  importBatches: ImportBatchAudit[];
}> => {
  const [sectionsList, firstWorkersPage, attendanceRows, catalogRows, batchRows] = await Promise.all([
    requestJson<ApiSectionDto[]>('/api/sections', { token }),
    requestJson<{ data: ApiWorkerDto[]; pagination: { totalPages: number } }>('/api/workers?page=1&pageSize=200', { token }),
    requestJson<ApiAttendanceDto[]>('/api/attendance', { token }),
    requestJson<AttendanceCatalogItem[]>('/api/catalog', { token }).catch(() => []),
    requestJson<ImportBatchAudit[]>('/api/imports', { token }).catch(() => []),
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
    sectionItems: sectionsList.map(s => ({ id: s.id, name: s.name, color: s.color })),
    catalog: catalogRows,
    attendance,
    importBatches: batchRows,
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
      department: worker.department ?? '',
      jobTitle: worker.jobTitle,
      hireDate: worker.hireDate,
      ...(worker.photo ? { photo: worker.photo } : {}),
      shift: worker.shift,
      ...(worker.scheduleCode ? { scheduleCode: worker.scheduleCode } : {}),
      ...(worker.rotatingShiftCode !== undefined ? { rotatingShiftCode: worker.rotatingShiftCode } : {}),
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
          department: w.department ?? '',
          jobTitle: w.jobTitle,
          hireDate: w.hireDate,
          ...(w.photo ? { photo: w.photo } : {}),
          shift: w.shift || 'Mañana',
          ...(w.scheduleCode ? { scheduleCode: w.scheduleCode } : {}),
          ...(w.rotatingShiftCode !== undefined ? { rotatingShiftCode: w.rotatingShiftCode } : {}),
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
      department: worker.department ?? '',
      jobTitle: worker.jobTitle,
      hireDate: worker.hireDate,
      photo: worker.photo ?? null,
      shift: worker.shift,
      ...(worker.scheduleCode ? { scheduleCode: worker.scheduleCode } : {}),
      ...(worker.rotatingShiftCode !== undefined ? { rotatingShiftCode: worker.rotatingShiftCode } : {}),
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

export const createSectionApi = async (token: string, name: string, color?: string): Promise<SectionItem> => {
  const created = await requestJson<ApiSectionDto>('/api/sections', {
    method: 'POST',
    token,
    body: JSON.stringify({ name, ...(color ? { color } : {}) }),
  });
  return { id: created.id, name: created.name, color: created.color };
};

export const updateSectionApi = async (
  token: string,
  id: string,
  patch: { name?: string; color?: string }
): Promise<SectionItem> => {
  const updated = await requestJson<ApiSectionDto>(`/api/sections/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(patch),
  });
  return { id: updated.id, name: updated.name, color: updated.color };
};

export const renameSectionApi = async (token: string, id: string, name: string): Promise<SectionItem> =>
  updateSectionApi(token, id, { name });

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

export interface WorkerDependencyCounts {
  attendanceRecords: number;
  attendanceHistory: number;
  workerAssignments: number;
  scheduleExceptions: number;
  importBatchReferences: number;
}

export interface WorkerDeletionPreviewItem {
  id: string;
  rut: string;
  name: string;
  section: string;
  active: boolean;
  deletedAt: string | null;
  dependencies: WorkerDependencyCounts;
  totalRelations: number;
  recommendedMode: 'LOGICAL' | 'PHYSICAL';
  warnings: string[];
}

export interface WorkerDeletionPreview {
  generatedAt: string;
  requestedCount: number;
  foundCount: number;
  missingIds: string[];
  workers: WorkerDeletionPreviewItem[];
  totals: WorkerDependencyCounts;
  confirmation: { logical: string; physical: string };
}

export interface WorkerDeletionResult {
  batchId: string;
  mode: 'LOGICAL' | 'PHYSICAL';
  requested: number;
  affected: number;
  historyAnonymized: number;
  backupRows: number;
  dependencies: Omit<WorkerDependencyCounts, 'importBatchReferences'>;
}

export const previewWorkerDeletionApi = async (token: string, workerIds: string[]): Promise<WorkerDeletionPreview> =>
  requestJson<WorkerDeletionPreview>('/api/workers/deletion-preview', {
    method: 'POST',
    token,
    body: JSON.stringify({ workerIds }),
  });

export const executeWorkerDeletionApi = async (
  token: string,
  payload: {
    workerIds: string[];
    mode: 'LOGICAL' | 'PHYSICAL';
    reason: string;
    confirmation: string;
    historyPolicy: 'ANONYMIZE' | 'PRESERVE';
    acknowledgeDependencies: true;
  }
): Promise<WorkerDeletionResult> =>
  requestJson<WorkerDeletionResult>('/api/workers/deletion', {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });

export const bulkUpdateWorkersApi = async (
  token: string,
  ids: string[],
  patch: {
    section?: string;
    department?: string;
    shift?: 'Mañana' | 'Tarde' | 'Noche';
    scheduleCode?: WorkScheduleCode;
    rotatingShiftCode?: RotatingShiftCode | null;
    active?: boolean;
  }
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
  return list.map(s => ({ id: s.id, name: s.name, color: s.color }));
};

export interface AttendanceWriteExtras {
  typeCode?: string;
  section?: string;
  reason?: string;
  documentRef?: string;
  scheduleCode?: WorkScheduleCode;
  rotatingShiftCode?: RotatingShiftCode | null;
  periodEndDate?: string;
  scheduledStartTime?: string;
  scheduledEndTime?: string;
  scheduledHours?: number;
  workedHours?: number;
  actualStartTime?: string;
  actualEndTime?: string;
  lateMinutes?: number;
  earlyExitMinutes?: number;
  exitMode?: 'EARLY_EXIT' | 'TEMPORARY_EXIT';
  crossesMidnight?: boolean;
  authorizedException?: boolean;
  authorizedBy?: string;
  notifiedBy?: string;
  notifiedAt?: string;
  compensatoryData?: AttendanceRecord['compensatoryData'];
  source?: string;
}

export const upsertAttendanceApi = async (
  token: string,
  workerId: string,
  dateKey: string,
  status: AttendanceStatus,
  comment?: string,
  extras?: AttendanceWriteExtras
): Promise<AttendanceRecord> => {
  const row = await requestJson<ApiAttendanceDto>(`/api/attendance/${workerId}/${dateKey}`, {
    method: 'PUT',
    token,
    body: JSON.stringify({
      status,
      ...(extras?.typeCode ? { typeCode: extras.typeCode } : {}),
      ...(extras?.section?.trim() ? { section: extras.section.trim() } : {}),
      ...(extras?.reason?.trim() ? { reason: extras.reason.trim().slice(0, 300) } : {}),
      ...(comment?.trim() ? { comment: comment.trim().slice(0, APP_CONFIG.limits.maxCommentLength) } : {}),
      ...(extras?.documentRef?.trim() ? { documentRef: extras.documentRef.trim().slice(0, 250) } : {}),
      ...(extras?.scheduleCode ? { scheduleCode: extras.scheduleCode } : {}),
      ...(extras?.rotatingShiftCode !== undefined ? { rotatingShiftCode: extras.rotatingShiftCode } : {}),
      ...(extras?.periodEndDate ? { periodEndDate: extras.periodEndDate } : {}),
      ...(extras?.scheduledStartTime ? { scheduledStartTime: extras.scheduledStartTime } : {}),
      ...(extras?.scheduledEndTime ? { scheduledEndTime: extras.scheduledEndTime } : {}),
      ...(extras?.scheduledHours !== undefined ? { scheduledHours: extras.scheduledHours } : {}),
      ...(extras?.workedHours !== undefined ? { workedHours: extras.workedHours } : {}),
      ...(extras?.actualStartTime ? { actualStartTime: extras.actualStartTime } : {}),
      ...(extras?.actualEndTime ? { actualEndTime: extras.actualEndTime } : {}),
      ...(extras?.lateMinutes !== undefined ? { lateMinutes: extras.lateMinutes } : {}),
      ...(extras?.earlyExitMinutes !== undefined ? { earlyExitMinutes: extras.earlyExitMinutes } : {}),
      ...(extras?.exitMode ? { exitMode: extras.exitMode } : {}),
      ...(extras?.crossesMidnight !== undefined ? { crossesMidnight: extras.crossesMidnight } : {}),
      ...(extras?.authorizedException !== undefined ? { authorizedException: extras.authorizedException } : {}),
      ...(extras?.authorizedBy?.trim() ? { authorizedBy: extras.authorizedBy.trim().slice(0, 80) } : {}),
      ...(extras?.notifiedBy?.trim() ? { notifiedBy: extras.notifiedBy.trim().slice(0, 120) } : {}),
      ...(extras?.notifiedAt?.trim() ? { notifiedAt: extras.notifiedAt.trim().slice(0, 40) } : {}),
      ...(extras?.compensatoryData ? { compensatoryData: extras.compensatoryData } : {}),
      ...(extras?.source ? { source: extras.source } : {}),
    }),
  });
  return toAttendanceRecord(row);
};

export const bulkUpsertAttendanceApi = async (
  token: string,
  records: ({
    workerId: string;
    dateKey: string;
    status: AttendanceStatus;
    comment?: string;
  } & AttendanceWriteExtras)[],
  source = 'BULK'
): Promise<{ workerId: string; record: AttendanceRecord }[]> => {
  const savedAll: { workerId: string; record: AttendanceRecord }[] = [];
  for (const batch of chunkArray(records, 2000)) {
    const res = await requestJson<{ records: ApiAttendanceDto[] }>('/api/attendance/bulk', {
      method: 'PUT',
      token,
      body: JSON.stringify({
        source,
        records: batch.map(r => ({
          workerId: r.workerId,
          dateKey: r.dateKey,
          status: r.status,
          ...(r.typeCode ? { typeCode: r.typeCode } : {}),
          ...(r.section?.trim() ? { section: r.section.trim() } : {}),
          ...(r.reason?.trim() ? { reason: r.reason.trim().slice(0, 300) } : {}),
          ...(r.comment?.trim() ? { comment: r.comment.trim().slice(0, APP_CONFIG.limits.maxCommentLength) } : {}),
          ...(r.documentRef?.trim() ? { documentRef: r.documentRef.trim().slice(0, 250) } : {}),
          ...(r.scheduleCode ? { scheduleCode: r.scheduleCode } : {}),
          ...(r.rotatingShiftCode !== undefined ? { rotatingShiftCode: r.rotatingShiftCode } : {}),
          ...(r.periodEndDate ? { periodEndDate: r.periodEndDate } : {}),
          ...(r.scheduledStartTime ? { scheduledStartTime: r.scheduledStartTime } : {}),
          ...(r.scheduledEndTime ? { scheduledEndTime: r.scheduledEndTime } : {}),
          ...(r.scheduledHours !== undefined ? { scheduledHours: r.scheduledHours } : {}),
          ...(r.workedHours !== undefined ? { workedHours: r.workedHours } : {}),
          ...(r.actualStartTime ? { actualStartTime: r.actualStartTime } : {}),
          ...(r.actualEndTime ? { actualEndTime: r.actualEndTime } : {}),
          ...(r.lateMinutes !== undefined ? { lateMinutes: r.lateMinutes } : {}),
          ...(r.earlyExitMinutes !== undefined ? { earlyExitMinutes: r.earlyExitMinutes } : {}),
          ...(r.exitMode ? { exitMode: r.exitMode } : {}),
          ...(r.crossesMidnight !== undefined ? { crossesMidnight: r.crossesMidnight } : {}),
          ...(r.authorizedException !== undefined ? { authorizedException: r.authorizedException } : {}),
          ...(r.authorizedBy ? { authorizedBy: r.authorizedBy } : {}),
          ...(r.notifiedBy ? { notifiedBy: r.notifiedBy } : {}),
          ...(r.notifiedAt ? { notifiedAt: r.notifiedAt } : {}),
          ...(r.compensatoryData ? { compensatoryData: r.compensatoryData } : {}),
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

export const fetchAttendanceHistoryApi = async (
  token: string,
  params: { workerId?: string; dateKey?: string; from?: string; to?: string; limit?: number } = {}
): Promise<AttendanceHistoryEntry[]> => {
  const qs = new URLSearchParams();
  if (params.workerId) qs.set('workerId', params.workerId);
  if (params.dateKey) qs.set('dateKey', params.dateKey);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<AttendanceHistoryEntry[]>(`/api/attendance/history${suffix}`, { token });
};

export const fetchCatalogApi = async (token: string): Promise<AttendanceCatalogItem[]> =>
  requestJson<AttendanceCatalogItem[]>('/api/catalog', { token });

export const createCatalogApi = async (
  token: string,
  input: Omit<AttendanceCatalogItem, 'id' | 'isSystem'>
): Promise<AttendanceCatalogItem> =>
  requestJson<AttendanceCatalogItem>('/api/catalog', {
    method: 'POST',
    token,
    body: JSON.stringify(input),
  });

export const updateCatalogApi = async (
  token: string,
  id: string,
  patch: Partial<Omit<AttendanceCatalogItem, 'id' | 'code' | 'isSystem'>>
): Promise<AttendanceCatalogItem> =>
  requestJson<AttendanceCatalogItem>(`/api/catalog/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(patch),
  });

export const toggleCatalogApi = async (token: string, id: string): Promise<AttendanceCatalogItem> =>
  requestJson<AttendanceCatalogItem>(`/api/catalog/${id}/toggle`, {
    method: 'POST',
    token,
  });

export interface CommitImportPayload {
  sourceType: 'OUTLOOK_TEXT' | 'FILE_XLSX' | 'FILE_XLS' | 'FILE_CSV' | 'FILE_PDF' | 'FILE_DOCX' | 'FILE_DOC' | 'FILE_TXT' | 'FILE_EML' | 'FILE_MSG';
  sourceName: string;
  rawExcerpt?: string;
  rejectedCount: number;
  modifiedCount: number;
  reactivateWorkerIds?: string[];
  newWorkers: Omit<Worker, 'id'>[];
  records: {
    workerId?: string;
    workerRut?: string;
    dateKey: string;
    status?: AttendanceStatus;
    typeCode?: string;
    section?: string;
    reason?: string;
    comment?: string;
    documentRef?: string;
    scheduleCode?: WorkScheduleCode;
    rotatingShiftCode?: RotatingShiftCode | null;
    periodEndDate?: string;
    scheduledStartTime?: string;
    scheduledEndTime?: string;
    scheduledHours?: number;
    workedHours?: number;
    actualStartTime?: string;
    actualEndTime?: string;
    lateMinutes?: number;
    earlyExitMinutes?: number;
    exitMode?: 'EARLY_EXIT' | 'TEMPORARY_EXIT';
    crossesMidnight?: boolean;
    authorizedException?: boolean;
    authorizedBy?: string;
    notifiedBy?: string;
    notifiedAt?: string;
    compensatoryData?: AttendanceRecord['compensatoryData'];
  }[];
}

export const fetchImportBatchesApi = async (token: string): Promise<ImportBatchAudit[]> =>
  requestJson<ImportBatchAudit[]>('/api/imports', { token });

export type ImportMatchClassification =
  | 'EXACT_RUT'
  | 'PROBABLE_NAME'
  | 'PARTIAL_MATCH'
  | 'INACTIVE_WORKER'
  | 'NEW_WORKER'
  | 'DUPLICATE_IN_FILE'
  | 'INSUFFICIENT_DATA'
  | 'CONFLICT';

export interface ImportMatchCandidate {
  key?: string;
  rut?: string;
  name?: string;
  section?: string;
  dateKey?: string;
}

export interface ImportMatchWorker {
  id: string;
  rut: string;
  name: string;
  section: string;
  jobTitle: string;
  active: boolean;
  deletedAt: string | null;
}

export interface ImportMatchResult {
  key: string | null;
  imported: ImportMatchCandidate;
  normalizedRut: string | null;
  rutValid: boolean;
  classification: ImportMatchClassification;
  matchKind: 'RUT' | 'NAME' | 'NONE';
  similarity: number | null;
  suggestedWorkerId: string | null;
  suggestedWorker: ImportMatchWorker | null;
  alternativeWorkers: ImportMatchWorker[];
  requiresHumanDecision: boolean;
  recommendedAction: string;
  reason: string;
}

export interface ImportMatchPreview {
  results: ImportMatchResult[];
  summary: Record<ImportMatchClassification | 'TOTAL', number>;
}

export const previewImportMatchesApi = async (
  token: string,
  candidates: ImportMatchCandidate[]
): Promise<ImportMatchPreview> =>
  requestJson<ImportMatchPreview>('/api/imports/match-preview', {
    method: 'POST',
    token,
    body: JSON.stringify({ candidates }),
  });

export const commitImportBatchApi = async (
  token: string,
  payload: CommitImportPayload
): Promise<{ batch: ImportBatchAudit; createdWorkers: Worker[]; appliedRecords: { workerId: string; record: AttendanceRecord }[] }> => {
  const res = await requestJson<{ batch: ImportBatchAudit; createdWorkers: ApiWorkerDto[]; appliedRecords: ApiAttendanceDto[] }>('/api/imports/commit', {
    method: 'POST',
    token,
    body: JSON.stringify({
      ...payload,
      newWorkers: payload.newWorkers.map(w => ({
        rut: w.rut,
        name: w.name,
        section: w.section,
        department: w.department ?? '',
        jobTitle: w.jobTitle,
        hireDate: w.hireDate,
        shift: w.shift || 'Mañana',
        active: w.active !== false,
      })),
    }),
  });
  return {
    batch: res.batch,
    createdWorkers: res.createdWorkers.map(toWorker),
    appliedRecords: res.appliedRecords.map(r => ({ workerId: r.workerId, record: toAttendanceRecord(r) })),
  };
};

export const rollbackImportBatchApi = async (
  token: string,
  batchId: string
): Promise<{ batch: ImportBatchAudit; restoredCount: number; deletedRecordsCount: number; removedWorkersCount: number }> =>
  requestJson(`/api/imports/${batchId}/rollback`, {
    method: 'POST',
    token,
  });

export const exportBackupApi = async (token: string): Promise<Record<string, unknown>> =>
  requestJson('/api/backup/export', { token });

export const restoreBackupApi = async (
  token: string,
  payload: unknown
): Promise<{ restoredWorkers: number; restoredAttendance: number; restoredCatalog: number }> =>
  requestJson('/api/backup/restore', {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });

export type DatabaseResetMode = 'OPERATIONAL' | 'FULL';

export interface DatabaseResetTableInfo {
  key: string;
  label: string;
  count: number;
  reason?: string;
}

export interface DatabaseResetPlan {
  mode: DatabaseResetMode;
  confirmationPhrase: string;
  deleteTables: DatabaseResetTableInfo[];
  preserveTables: DatabaseResetTableInfo[];
  totalToDelete: number;
  warnings: string[];
}

export interface DatabaseResetPreview {
  generatedAt: string;
  operational: DatabaseResetPlan;
  full: DatabaseResetPlan;
}

export interface DatabaseResetResult {
  mode: DatabaseResetMode;
  backupPath: string;
  backup: Record<string, unknown>;
  deleted: Record<string, number>;
  preservedAdmin: string | null;
  audit: { changedBy: string; action: string };
  requiresRestart: boolean;
}

export const previewDatabaseResetApi = async (token: string): Promise<DatabaseResetPreview> =>
  requestJson('/api/backup/reset-preview', { token });

export const executeDatabaseResetApi = async (
  token: string,
  input: { mode: DatabaseResetMode; confirmation: string; reason?: string }
): Promise<DatabaseResetResult> =>
  requestJson('/api/backup/reset', {
    method: 'POST',
    token,
    body: JSON.stringify(input),
  });

export const fetchParametersApi = async (token: string): Promise<{
  system: SystemParameters;
  reasons: string[];
  rolePermissions: RolePermissionsMap;
}> => requestJson('/api/parameters', { token });

export const saveReasonsParameterApi = async (token: string, reasons: string[]): Promise<{ reasons: string[] }> =>
  requestJson('/api/parameters/reasons', {
    method: 'PUT',
    token,
    body: JSON.stringify(reasons),
  });

export const saveSystemParameterApi = async (token: string, system: SystemParameters): Promise<{ system: SystemParameters }> =>
  requestJson('/api/parameters/system', {
    method: 'PUT',
    token,
    body: JSON.stringify(system),
  });

export const saveRolePermissionsApi = async (
  token: string,
  rolePermissions: RolePermissionsMap
): Promise<{ rolePermissions: RolePermissionsMap }> =>
  requestJson('/api/parameters/rolePermissions', {
    method: 'PUT',
    token,
    body: JSON.stringify(rolePermissions),
  });

export const fetchUsersApi = async (token: string): Promise<AppUserItem[]> =>
  requestJson('/api/users', { token });

export const createUserApi = async (
  token: string,
  input: { username: string; name: string; role: UserRole; active?: boolean }
): Promise<AppUserItem> =>
  requestJson('/api/users', {
    method: 'POST',
    token,
    body: JSON.stringify(input),
  });

export const updateUserApi = async (
  token: string,
  id: string,
  patch: { name?: string; role?: UserRole; active?: boolean }
): Promise<AppUserItem> =>
  requestJson(`/api/users/${id}`, {
    method: 'PATCH',
    token,
    body: JSON.stringify(patch),
  });

export const toggleUserActiveApi = async (token: string, id: string): Promise<AppUserItem> =>
  requestJson(`/api/users/${id}/toggle`, {
    method: 'POST',
    token,
  });

export const fetchAdminAuditApi = async (token: string): Promise<AdminAuditSummary> =>
  requestJson('/api/admin/audit', { token });

export const recordExportAuditApi = async (
  token: string,
  input: { format: 'CSV' | 'XLSX' | 'PDF' | 'JSON'; module: string; scope?: string; fileName?: string; rowCount?: number }
): Promise<void> => {
  try {
    await requestJson('/api/admin/audit/export', {
      method: 'POST',
      token,
      timeoutMs: 4_000,
      body: JSON.stringify(input),
    });
  } catch {
    // Trazabilidad no bloqueante en caso de exportación sin red o perfil VIEWER
  }
};

export const fetchAiStatusApi = async (token: string): Promise<AiConfigSummary> =>
  requestJson('/api/ai/status', { token });

export const fetchAiConfigApi = async (token: string): Promise<AiConfigSummary> =>
  requestJson('/api/ai/config', { token });

export const saveAiConfigApi = async (
  token: string,
  input: { apiKey?: string; model?: string; endpointUrl?: string; enabled?: boolean }
): Promise<AiConfigSummary> =>
  requestJson('/api/ai/config', {
    method: 'PUT',
    token,
    body: JSON.stringify(input),
  });

export const deleteAiConfigApi = async (token: string): Promise<AiConfigSummary> =>
  requestJson('/api/ai/config', {
    method: 'DELETE',
    token,
  });

export const testAiConnectionApi = async (
  token: string,
  input: { apiKey?: string; model?: string; endpointUrl?: string; timeoutMs?: number } = {}
): Promise<SubqTestResult> =>
  requestJson('/api/ai/test', {
    method: 'POST',
    token,
    timeoutMs: Math.max((input.timeoutMs ?? 25_000) + 5_000, 30_000),
    body: JSON.stringify(input),
  });

export const parseWithSubqApi = async (
  token: string,
  input: { text: string; sourceType?: string; sourceName?: string; referenceYear?: number; timeoutMs?: number },
  signal?: AbortSignal
): Promise<SubqParseResponse> =>
  requestJson('/api/ai/parse', {
    method: 'POST',
    token,
    signal,
    timeoutMs: Math.max((input.timeoutMs ?? 120_000) + 15_000, 135_000),
    body: JSON.stringify(input),
  });

// --- Planificación: Jornadas, Turnos A/B/C/D, Feriados Chile, Excepciones y Asignaciones ---

export const fetchPlanningBootstrapApi = async (token: string): Promise<PlanningBootstrapPayload> =>
  requestJson('/api/planning/bootstrap', { token });

export const updateWorkScheduleApi = async (
  token: string,
  code: WorkScheduleCode,
  patch: {
    startTime: string;
    endTime: string;
    enabled: boolean;
    color: string;
    validFrom?: string | null;
    validTo?: string | null;
    reason?: string;
  }
): Promise<WorkScheduleConfig> =>
  requestJson(`/api/planning/work-schedules/${code}`, {
    method: 'PUT',
    token,
    body: JSON.stringify(patch),
  });

export const saveSectionScheduleApi = async (
  token: string,
  sectionName: string,
  payload: {
    weeklyMatrix: WeeklyScheduleMatrix;
    holidayPolicy: SectionHolidayPolicy;
    validFrom?: string | null;
    validTo?: string | null;
    active: boolean;
    notes?: string;
    reason?: string;
  }
): Promise<{ schedule: SectionScheduleConfig; warnings: string[] }> =>
  requestJson(`/api/planning/sections/${encodeURIComponent(sectionName)}`, {
    method: 'PUT',
    token,
    body: JSON.stringify(payload),
  });

export const copySectionScheduleApi = async (
  token: string,
  targetSection: string,
  sourceSection: string
): Promise<SectionScheduleConfig> =>
  requestJson(
    `/api/planning/sections/${encodeURIComponent(targetSection)}/copy-from/${encodeURIComponent(sourceSection)}`,
    { method: 'POST', token }
  );

export const saveShiftConfigApi = async (
  token: string,
  sectionName: string,
  shiftCode: RotatingShiftCode,
  payload: {
    name?: string;
    workingDays: number[];
    restDays: number[];
    allowedSchedules: WorkScheduleCode[];
    rotationCycle?: SectionShiftConfig['rotationCycle'];
    validFrom?: string | null;
    validTo?: string | null;
    active: boolean;
    notes?: string;
    reason?: string;
  }
): Promise<SectionShiftConfig> =>
  requestJson(`/api/planning/shifts/${encodeURIComponent(sectionName)}/${shiftCode}`, {
    method: 'PUT',
    token,
    body: JSON.stringify(payload),
  });

export const syncChileanHolidaysApi = async (
  token: string,
  year: number
): Promise<{ year: number; added: number; holidays: ChileanHolidayItem[] }> =>
  requestJson('/api/planning/holidays/sync', {
    method: 'POST',
    token,
    body: JSON.stringify({ year }),
  });

export const createCustomHolidayApi = async (
  token: string,
  payload: {
    dateKey: string;
    name: string;
    holidayType: ChileanHolidayType;
    territorialScope: string;
    irrenunciable: boolean;
    movable: boolean;
    source: string;
  }
): Promise<ChileanHolidayItem> =>
  requestJson('/api/planning/holidays', {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });

export const deleteHolidayApi = async (token: string, id: string): Promise<void> => {
  await requestJson(`/api/planning/holidays/${id}`, { method: 'DELETE', token });
};

export const createScheduleExceptionApi = async (
  token: string,
  payload: {
    dateKey: string;
    scope: 'SECTION' | 'WORKER';
    sectionName?: string;
    workerId?: string;
    workStatus: 'WORKS' | 'RESTS';
    allowedSchedules: WorkScheduleCode[];
    shiftCode?: RotatingShiftCode | null;
    reason: string;
    legalWarningAck: boolean;
    validFrom?: string | null;
    validTo?: string | null;
  }
): Promise<ScheduleExceptionItem> =>
  requestJson('/api/planning/exceptions', {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });

export const deleteScheduleExceptionApi = async (token: string, id: string): Promise<void> => {
  await requestJson(`/api/planning/exceptions/${id}`, { method: 'DELETE', token });
};

export const assignWorkerScheduleApi = async (
  token: string,
  workerId: string,
  payload: {
    sectionName?: string;
    shiftCode: RotatingShiftCode | null;
    scheduleCode: WorkScheduleCode;
    workingDays: number[];
    restDays: number[];
    validFrom: string;
    validTo?: string | null;
    isException: boolean;
    reason?: string;
  }
): Promise<WorkerAssignmentItem> =>
  requestJson(`/api/planning/workers/${workerId}/assignments`, {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });
