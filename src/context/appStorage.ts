import { APP_CONFIG, DEFAULT_ATTENDANCE_CATALOG } from '../config/appConfig';
import {
  AttendanceCatalogItem, AttendanceData, AttendanceHistoryEntry, AttendanceRecord,
  AttendanceStatus, ImportBatchAudit, User, UserRole, Worker,
} from '../types/domain';
import { formatDateKey, isValidDateKey } from '../utils/dateUtils';
import { readJson, readString, writeJson, writeString, type KeyValueStorage } from '../utils/storage';

export type Theme = 'light' | 'dark';

const SAFE_IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const USER_ROLES = new Set<string>(Object.values(UserRole));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const ATTENDANCE_STATUSES = new Set<string>(Object.values(AttendanceStatus));

const getSessionStorage = (): KeyValueStorage | null => {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
};

const sanitizeWorker = (value: unknown): Worker | null => {
  if (!isRecord(value)) return null;
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name) || !isNonEmptyString(value.section)) return null;
  if (typeof value.rut !== 'string') return null;

  const hireDate =
    typeof value.hireDate === 'string' && isValidDateKey(value.hireDate) && value.hireDate >= '1900-01-01'
      ? value.hireDate
      : formatDateKey(new Date());

  return {
    id: value.id.trim().slice(0, 64),
    name: value.name.trim().slice(0, 120),
    rut: value.rut.trim().slice(0, 20),
    section: value.section.trim().slice(0, 80),
    department: typeof value.department === 'string' ? value.department.trim().slice(0, 80) : '',
    jobTitle: typeof value.jobTitle === 'string' ? value.jobTitle.trim().slice(0, 80) : '',
    hireDate,
    photo: typeof value.photo === 'string' && SAFE_IMAGE_DATA_URL.test(value.photo) ? value.photo : undefined,
    active: value.active !== false,
    shift: value.shift === 'Noche' ? 'Noche' : value.shift === 'Tarde' ? 'Tarde' : 'Mañana',
    scheduleCode:
      value.scheduleCode === 'NOCHE' || value.scheduleCode === 'TARDE' || value.scheduleCode === 'MANANA'
        ? value.scheduleCode
        : (value.shift === 'Noche' ? 'NOCHE' : value.shift === 'Tarde' ? 'TARDE' : 'MANANA'),
    rotatingShiftCode:
      typeof value.rotatingShiftCode === 'string' && ['A', 'B', 'C', 'D'].includes(value.rotatingShiftCode.toUpperCase())
        ? (value.rotatingShiftCode.toUpperCase() as 'A' | 'B' | 'C' | 'D')
        : null,
  };
};

/** Valida y normaliza trabajadores guardados. Devuelve null si el dato no es un arreglo. */
export const sanitizeWorkers = (value: unknown): Worker[] | null => {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: Worker[] = [];
  for (const item of value) {
    const worker = sanitizeWorker(item);
    if (!worker) continue;
    if (seen.has(worker.id)) continue;
    seen.add(worker.id);
    result.push(worker);
  }
  return result;
};

const sanitizeAttendanceRecord = (dateKey: string, value: unknown): AttendanceRecord | null => {
  if (!isRecord(value)) return null;
  const status = value.status;
  if (typeof status !== 'string' || !ATTENDANCE_STATUSES.has(status)) return null;
  return {
    dateKey,
    status: status as AttendanceStatus,
    typeCode: typeof value.typeCode === 'string' ? value.typeCode.slice(0, 30) : undefined,
    originalCode: typeof value.originalCode === 'string' ? value.originalCode.slice(0, 30) : undefined,
    periodEndDate: typeof value.periodEndDate === 'string' && isValidDateKey(value.periodEndDate) ? value.periodEndDate : undefined,
    section: typeof value.section === 'string' ? value.section.slice(0, 80) : undefined,
    reason: typeof value.reason === 'string' ? value.reason.slice(0, 300) : undefined,
    comment: typeof value.comment === 'string' ? value.comment.slice(0, 500) : undefined,
    documentRef: typeof value.documentRef === 'string' ? value.documentRef.slice(0, 250) : undefined,
    scheduleCode:
      value.scheduleCode === 'NOCHE' || value.scheduleCode === 'TARDE' || value.scheduleCode === 'MANANA'
        ? value.scheduleCode
        : undefined,
    rotatingShiftCode:
      typeof value.rotatingShiftCode === 'string' && ['A', 'B', 'C', 'D'].includes(value.rotatingShiftCode.toUpperCase())
        ? (value.rotatingShiftCode.toUpperCase() as 'A' | 'B' | 'C' | 'D')
        : undefined,
    scheduledStartTime: typeof value.scheduledStartTime === 'string' ? value.scheduledStartTime.slice(0, 5) : undefined,
    scheduledEndTime: typeof value.scheduledEndTime === 'string' ? value.scheduledEndTime.slice(0, 5) : undefined,
    scheduledMinutes: typeof value.scheduledMinutes === 'number' && Number.isFinite(value.scheduledMinutes) ? value.scheduledMinutes : undefined,
    workedMinutes: typeof value.workedMinutes === 'number' && Number.isFinite(value.workedMinutes) ? value.workedMinutes : undefined,
    scheduledHours: typeof value.scheduledHours === 'number' && Number.isFinite(value.scheduledHours) ? value.scheduledHours : undefined,
    workedHours: typeof value.workedHours === 'number' && Number.isFinite(value.workedHours) ? value.workedHours : undefined,
    actualStartTime: typeof value.actualStartTime === 'string' ? value.actualStartTime.slice(0, 5) : undefined,
    actualEndTime: typeof value.actualEndTime === 'string' ? value.actualEndTime.slice(0, 5) : undefined,
    lateMinutes: typeof value.lateMinutes === 'number' && Number.isFinite(value.lateMinutes) ? value.lateMinutes : undefined,
    earlyExitMinutes: typeof value.earlyExitMinutes === 'number' && Number.isFinite(value.earlyExitMinutes) ? value.earlyExitMinutes : undefined,
    exitMode: value.exitMode === 'EARLY_EXIT' || value.exitMode === 'TEMPORARY_EXIT' ? value.exitMode : undefined,
    crossesMidnight: typeof value.crossesMidnight === 'boolean' ? value.crossesMidnight : undefined,
    authorizedException: typeof value.authorizedException === 'boolean' ? value.authorizedException : undefined,
    authorizedBy: typeof value.authorizedBy === 'string' ? value.authorizedBy.slice(0, 80) : undefined,
    notifiedBy: typeof value.notifiedBy === 'string' ? value.notifiedBy.slice(0, 120) : undefined,
    notifiedAt: typeof value.notifiedAt === 'string' ? value.notifiedAt.slice(0, 40) : undefined,
    isConfidentialMedical: typeof value.isConfidentialMedical === 'boolean' ? value.isConfidentialMedical : undefined,
    compensatoryData: isRecord(value.compensatoryData)
      ? (value.compensatoryData as AttendanceRecord['compensatoryData'])
      : undefined,
    updatedAt: typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : Date.now(),
    updatedBy: typeof value.updatedBy === 'string' ? value.updatedBy.slice(0, 80) : undefined,
  };
};

/** Valida y normaliza los registros de asistencia. Devuelve null si el dato no es un objeto. */
export const sanitizeAttendance = (value: unknown): AttendanceData | null => {
  if (!isRecord(value)) return null;
  const result: AttendanceData = {};
  for (const [workerId, records] of Object.entries(value)) {
    const cleanWorkerId = workerId.trim().slice(0, 64);
    if (!cleanWorkerId || !isRecord(records)) continue;
    const cleanRecords: Record<string, AttendanceRecord> = {};
    for (const [dateKey, record] of Object.entries(records)) {
      if (!isValidDateKey(dateKey)) continue;
      const clean = sanitizeAttendanceRecord(dateKey, record);
      if (clean) cleanRecords[dateKey] = clean;
    }
    if (Object.keys(cleanRecords).length > 0) result[cleanWorkerId] = cleanRecords;
  }
  return result;
};

export const sanitizeSections = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const name = item.trim().slice(0, 80);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
};

export interface AuthSession {
  user: User;
  token: string | null;
  mode: 'api' | 'local';
}

export const loadAuthSession = (): AuthSession | null => {
  const session = getSessionStorage();
  if (!session) return null;
  const rawUser = readJson<unknown>(APP_CONFIG.authUserStorageKey, null, undefined, session);
  if (!isRecord(rawUser) || !isNonEmptyString(rawUser.username) || !isNonEmptyString(rawUser.name)) return null;
  if (typeof rawUser.role !== 'string' || !USER_ROLES.has(rawUser.role)) return null;
  const token = readString(APP_CONFIG.authTokenStorageKey, '', session) || null;
  const mode: 'api' | 'local' = rawUser.mode === 'api' && token ? 'api' : 'local';
  return {
    user: {
      username: rawUser.username.slice(0, 80),
      name: rawUser.name.slice(0, 120),
      role: rawUser.role as UserRole,
    },
    token,
    mode,
  };
};

export const saveAuthSession = (sessionData: AuthSession): void => {
  const session = getSessionStorage();
  if (!session) return;
  writeJson(APP_CONFIG.authUserStorageKey, { ...sessionData.user, mode: sessionData.mode }, session);
  if (sessionData.token) writeString(APP_CONFIG.authTokenStorageKey, sessionData.token, session);
  else session.removeItem(APP_CONFIG.authTokenStorageKey);
};

export const clearAuthSession = (): void => {
  const session = getSessionStorage();
  if (!session) return;
  try {
    session.removeItem(APP_CONFIG.authUserStorageKey);
    session.removeItem(APP_CONFIG.authTokenStorageKey);
  } catch {
    // Modo privado/bloqueado: ignorar.
  }
};

export const loadWorkers = (fallback: Worker[]): Worker[] =>
  readJson(APP_CONFIG.workersStorageKey, fallback, sanitizeWorkers);

export const saveWorkers = (workers: Worker[]): boolean =>
  writeJson(APP_CONFIG.workersStorageKey, workers);

export const loadAttendance = (fallback: AttendanceData): AttendanceData =>
  readJson(APP_CONFIG.attendanceStorageKey, fallback, sanitizeAttendance);

export const saveAttendance = (attendance: AttendanceData): boolean =>
  writeJson(APP_CONFIG.attendanceStorageKey, attendance);

export const loadSections = (fallback: string[]): string[] =>
  readJson(APP_CONFIG.sectionsStorageKey, fallback, sanitizeSections);

export const saveSections = (sections: string[]): boolean =>
  writeJson(APP_CONFIG.sectionsStorageKey, sections);

export const loadTheme = (): Theme =>
  readString(APP_CONFIG.themeStorageKey, 'light') === 'dark' ? 'dark' : 'light';

export const saveTheme = (theme: Theme): boolean =>
  writeString(APP_CONFIG.themeStorageKey, theme);

export const sanitizeCatalog = (value: unknown): AttendanceCatalogItem[] | null => {
  if (!Array.isArray(value)) return null;
  const result: AttendanceCatalogItem[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || !isNonEmptyString(item.code) || !isNonEmptyString(item.name)) continue;
    if (typeof item.baseStatus !== 'string' || !ATTENDANCE_STATUSES.has(item.baseStatus)) continue;
    const code = item.code.trim().toUpperCase().slice(0, 30);
    if (seen.has(code)) continue;
    seen.add(code);
    result.push({
      id: isNonEmptyString(item.id) ? item.id.slice(0, 64) : `cat-${code}`,
      code,
      name: item.name.trim().slice(0, 80),
      shortCode: isNonEmptyString(item.shortCode) ? item.shortCode.trim().toUpperCase().slice(0, 8) : code.slice(0, 3),
      baseStatus: item.baseStatus as AttendanceStatus,
      category: typeof item.category === 'string' ? item.category.slice(0, 60) : undefined,
      statisticalTreatment: typeof item.statisticalTreatment === 'string' ? item.statisticalTreatment.slice(0, 60) : undefined,
      color: typeof item.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(item.color) ? item.color : '#64748b',
      requiresReason: Boolean(item.requiresReason),
      requiresDocument: Boolean(item.requiresDocument),
      countsAsAbsence: Boolean(item.countsAsAbsence),
      isHistorical: Boolean(item.isHistorical),
      allowsPeriod: Boolean(item.allowsPeriod),
      requiresAuthorization: Boolean(item.requiresAuthorization),
      requiresSchedule: Boolean(item.requiresSchedule),
      metadataConfig: typeof item.metadataConfig === 'string' ? item.metadataConfig : undefined,
      active: item.active !== false,
      isSystem: Boolean(item.isSystem),
      sortOrder: typeof item.sortOrder === 'number' ? item.sortOrder : 100,
    });
  }
  return result.length > 0 ? result : null;
};

export const loadCatalog = (): AttendanceCatalogItem[] =>
  readJson(APP_CONFIG.catalogStorageKey, DEFAULT_ATTENDANCE_CATALOG, sanitizeCatalog);

export const saveCatalog = (items: AttendanceCatalogItem[]): boolean =>
  writeJson(APP_CONFIG.catalogStorageKey, items);

export const loadHistory = (): AttendanceHistoryEntry[] =>
  readJson(APP_CONFIG.historyStorageKey, [], v => (Array.isArray(v) ? (v as AttendanceHistoryEntry[]) : null));

export const saveHistory = (entries: AttendanceHistoryEntry[]): boolean =>
  writeJson(APP_CONFIG.historyStorageKey, entries.slice(0, 500));

export const loadImportAudit = (): ImportBatchAudit[] =>
  readJson(APP_CONFIG.importAuditStorageKey, [], v => (Array.isArray(v) ? (v as ImportBatchAudit[]) : null));

export const saveImportAudit = (batches: ImportBatchAudit[]): boolean =>
  writeJson(APP_CONFIG.importAuditStorageKey, batches.slice(0, 100));
