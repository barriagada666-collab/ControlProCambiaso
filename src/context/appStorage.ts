import { APP_CONFIG } from '../config/appConfig';
import { AttendanceData, AttendanceRecord, AttendanceStatus, User, UserRole, Worker } from '../types/domain';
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
    jobTitle: typeof value.jobTitle === 'string' ? value.jobTitle.trim().slice(0, 80) : '',
    hireDate,
    photo: typeof value.photo === 'string' && SAFE_IMAGE_DATA_URL.test(value.photo) ? value.photo : undefined,
    active: value.active !== false,
    shift: value.shift === 'Tarde' ? 'Tarde' : 'Mañana',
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
    comment: typeof value.comment === 'string' ? value.comment.slice(0, 500) : undefined,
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
