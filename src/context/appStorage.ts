import { APP_CONFIG } from '../config/appConfig';
import {
  AttendanceData, AttendanceRecord, AttendanceStatus, JustificationStatus, Worker,
} from '../types/domain';
import { isValidDateKey } from '../utils/dateUtils';
import { readJson, readString, writeJson, writeString } from '../utils/storage';

export type Theme = 'light' | 'dark';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const str = (value: unknown, max = 120): string | undefined =>
  typeof value === 'string' ? value.trim().slice(0, max) || undefined : undefined;

const dateKey = (value: unknown): string | undefined =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

const timeValue = (value: unknown): string | undefined =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : undefined;

const ATTENDANCE_STATUSES = new Set<string>(Object.values(AttendanceStatus));

/** Migra los valores del modelo anterior a los códigos oficiales. */
const migrateLegacyStatus = (status: string, comment?: string): AttendanceStatus | null => {
  const legacy: Record<string, AttendanceStatus> = {
    PRESENT: AttendanceStatus.PRESENT,
    ABSENT: comment ? AttendanceStatus.ABSENT_WITH_NOTICE : AttendanceStatus.ABSENT,
    LATE: AttendanceStatus.LATE,
    LICENSE: AttendanceStatus.LICENSE,
    VACATION: AttendanceStatus.VACATION,
    PERMIT: AttendanceStatus.PERMIT,
    P: AttendanceStatus.PRESENT,
    PP: AttendanceStatus.PRESENT,
    AS: AttendanceStatus.ABSENT,
    AC: AttendanceStatus.ABSENT_WITH_NOTICE,
    AT: AttendanceStatus.LATE,
    PE: AttendanceStatus.PERMIT,
    L: AttendanceStatus.LICENSE,
    V: AttendanceStatus.VACATION,
    LB: AttendanceStatus.FREE,
    FE: AttendanceStatus.HOLIDAY,
  };
  if (legacy[status]) return legacy[status];
  if (ATTENDANCE_STATUSES.has(status)) return status as AttendanceStatus;
  return null;
};

const sanitizeWorker = (value: unknown): Worker | null => {
  if (!isRecord(value)) return null;
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name) || !isNonEmptyString(value.section)) return null;
  if (typeof value.rut !== 'string') return null;
  const shift = value.shift === 'Tarde' || value.shift === 'Noche' || value.shift === 'Rotativo' ? value.shift : 'Mañana';
  const contractTypes = ['Indefinido', 'Plazo fijo', 'Obra faena', 'Honorarios', 'Part-time'];
  const laborStatuses = ['ACTIVO', 'INACTIVO', 'LICENCIA', 'FINIQUITO'];
  return {
    id: value.id.trim().slice(0, 64),
    name: value.name.trim().slice(0, 120),
    rut: value.rut.trim().slice(0, 20),
    section: value.section.trim().slice(0, 80),
    area: str(value.area, 80),
    jobTitle: str(value.jobTitle, 80) ?? '',
    hireDate: dateKey(value.hireDate) ?? new Date().toISOString().slice(0, 10),
    email: str(value.email, 120),
    photo: typeof value.photo === 'string' && value.photo.startsWith('data:image/') ? value.photo : undefined,
    active: value.active !== false,
    shift,
    contractType: contractTypes.includes(String(value.contractType)) ? (value.contractType as Worker['contractType']) : 'Indefinido',
    workday: str(value.workday, 60) ?? 'Jornada completa',
    shiftId: str(value.shiftId, 64),
    supervisorId: str(value.supervisorId, 64),
    laborStatus: laborStatuses.includes(String(value.laborStatus)) ? (value.laborStatus as Worker['laborStatus']) : (value.active === false ? 'INACTIVO' : 'ACTIVO'),
    terminationDate: dateKey(value.terminationDate),
    observations: str(value.observations, 500),
    createdAt: str(value.createdAt, 40),
    updatedAt: str(value.updatedAt, 40),
  };
};

/** Valida y normaliza trabajadores guardados. Devuelve null si el dato no es un arreglo. */
export const sanitizeWorkers = (value: unknown): Worker[] | null => {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: Worker[] = [];
  for (const item of value) {
    const worker = sanitizeWorker(item);
    if (!worker || seen.has(worker.id)) continue;
    seen.add(worker.id);
    result.push(worker);
  }
  return result;
};

const sanitizeAttendanceRecord = (dateKeyValue: string, value: unknown): AttendanceRecord | null => {
  if (!isRecord(value)) return null;
  const comment = str(value.comment, APP_CONFIG.limits.maxCommentLength);
  const status = typeof value.status === 'string' ? migrateLegacyStatus(value.status, comment) : null;
  if (!status) return null;
  const justificationStatuses: JustificationStatus[] = ['PENDIENTE', 'APROBADA', 'RECHAZADA', 'NO_APLICA'];
  const justificationStatus = justificationStatuses.includes(value.justificationStatus as JustificationStatus)
    ? (value.justificationStatus as JustificationStatus)
    : undefined;
  return {
    dateKey: dateKeyValue,
    status,
    comment,
    scheduledStart: timeValue(value.scheduledStart),
    scheduledEnd: timeValue(value.scheduledEnd),
    actualStart: timeValue(value.actualStart),
    actualEnd: timeValue(value.actualEnd),
    lateMinutes: typeof value.lateMinutes === 'number' && value.lateMinutes >= 0 ? Math.round(value.lateMinutes) : undefined,
    workedMinutes: typeof value.workedMinutes === 'number' && value.workedMinutes >= 0 ? Math.round(value.workedMinutes) : undefined,
    justification: str(value.justification, 500),
    justificationStatus,
    justifiedBy: str(value.justifiedBy, 80),
    updatedAt: typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : Date.now(),
    updatedBy: str(value.updatedBy, 80),
  };
};

/** Valida y normaliza los registros de asistencia. Devuelve null si el dato no es un objeto. */
export const sanitizeAttendance = (value: unknown): AttendanceData | null => {
  if (!isRecord(value)) return null;
  const result: AttendanceData = {};
  for (const [workerId, records] of Object.entries(value)) {
    if (!isRecord(records)) continue;
    const cleanRecords: Record<string, AttendanceRecord> = {};
    for (const [key, record] of Object.entries(records)) {
      if (!isValidDateKey(key)) continue;
      const clean = sanitizeAttendanceRecord(key, record);
      if (clean) cleanRecords[key] = clean;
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

