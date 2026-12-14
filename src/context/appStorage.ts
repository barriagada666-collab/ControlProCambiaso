import { APP_CONFIG } from '../config/appConfig';
import { AttendanceData, AttendanceRecord, AttendanceStatus, Worker } from '../types/domain';
import { isValidDateKey } from '../utils/dateUtils';
import { readJson, readString, writeJson, writeString } from '../utils/storage';

export type Theme = 'light' | 'dark';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const ATTENDANCE_STATUSES = new Set<string>(Object.values(AttendanceStatus));

const sanitizeWorker = (value: unknown): Worker | null => {
  if (!isRecord(value)) return null;
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name) || !isNonEmptyString(value.section)) return null;
  if (typeof value.rut !== 'string') return null;
  return {
    id: value.id.trim().slice(0, 64),
    name: value.name.trim().slice(0, 120),
    rut: value.rut.trim().slice(0, 20),
    section: value.section.trim().slice(0, 80),
    jobTitle: typeof value.jobTitle === 'string' ? value.jobTitle.trim().slice(0, 80) : '',
    hireDate: typeof value.hireDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.hireDate)
      ? value.hireDate
      : new Date().toISOString().slice(0, 10),
    photo: typeof value.photo === 'string' && value.photo.startsWith('data:image/') ? value.photo : undefined,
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
    if (!isRecord(records)) continue;
    const cleanRecords: Record<string, AttendanceRecord> = {};
    for (const [dateKey, record] of Object.entries(records)) {
      if (!isValidDateKey(dateKey)) continue;
      const clean = sanitizeAttendanceRecord(dateKey, record);
      if (clean) cleanRecords[dateKey] = clean;
    }
    if (Object.keys(cleanRecords).length > 0) result[workerId] = cleanRecords;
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
