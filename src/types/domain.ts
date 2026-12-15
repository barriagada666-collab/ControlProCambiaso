/**
 * Modelo de dominio del sistema de control de asistencia.
 * Los estados usan el catálogo oficial de nueve códigos (P, AC, AS, AT, PE, LIC, LB, FE, Vac).
 */

export enum UserRole {
  ADMIN = 'ADMIN',
  SUPERVISOR = 'SUPERVISOR',
  VIEWER = 'VIEWER',
}

export enum AttendanceStatus {
  PRESENT = 'P',
  ABSENT_WITH_NOTICE = 'AC',
  ABSENT = 'AS',
  LATE = 'AT',
  PERMIT = 'PE',
  LICENSE = 'LIC',
  FREE = 'LB',
  HOLIDAY = 'FE',
  VACATION = 'Vac',
}

const ATTENDANCE_STATUS_CODES = [
  AttendanceStatus.PRESENT,
  AttendanceStatus.ABSENT_WITH_NOTICE,
  AttendanceStatus.ABSENT,
  AttendanceStatus.LATE,
  AttendanceStatus.PERMIT,
  AttendanceStatus.LICENSE,
  AttendanceStatus.FREE,
  AttendanceStatus.HOLIDAY,
  AttendanceStatus.VACATION,
] as const;

export type AttendanceStatusCode = (typeof ATTENDANCE_STATUS_CODES)[number];

export enum AttendanceType {
  VALID = 'VALID',
  INVALID = 'INVALID',
}

export type LaborStatus = 'ACTIVO' | 'INACTIVO' | 'LICENCIA' | 'FINIQUITO';
export type ContractType = 'Indefinido' | 'Plazo fijo' | 'Obra faena' | 'Honorarios' | 'Part-time';
export type ShiftName = 'Mañana' | 'Tarde' | 'Noche' | 'Rotativo';

export interface Worker {
  id: string;
  rut: string;
  name: string;
  /** Departamento al que pertenece el trabajador. */
  section: string;
  area?: string;
  jobTitle: string;
  hireDate: string;
  email?: string;
  photo?: string; // Base64
  active: boolean; // Soft delete: nunca se borra el historial
  shift: ShiftName;
  contractType?: ContractType;
  workday?: string;
  shiftId?: string;
  supervisorId?: string;
  laborStatus?: LaborStatus;
  terminationDate?: string;
  observations?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type JustificationStatus = 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' | 'NO_APLICA';

export interface AttendanceRecord {
  dateKey: string; // YYYY-MM-DD
  status: AttendanceStatus;
  comment?: string;
  scheduledStart?: string; // HH:mm
  scheduledEnd?: string;
  actualStart?: string;
  actualEnd?: string;
  lateMinutes?: number;
  workedMinutes?: number;
  justification?: string;
  justificationStatus?: JustificationStatus;
  justifiedBy?: string;
  updatedAt: number;
  updatedBy?: string;
}

export interface AttendanceData {
  [workerId: string]: {
    [dateKey: string]: AttendanceRecord;
  };
}

export interface User {
  id: string;
  username: string;
  role: UserRole;
  name: string;
  avatar?: string;
  passwordHash?: string;
  active?: boolean;
  /** Departamentos visibles para el perfil Supervisor. Vacío = todos. */
  sectionScope?: string[];
  createdAt?: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  userId: string;
  username: string;
  role: UserRole;
  module: string;
  action: string;
  entity: string;
  entityId?: string;
  before?: string;
  after?: string;
  result: 'OK' | 'ERROR';
  reason?: string;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  format: string;
  importedAt: string;
  importedBy: string;
  rows: number;
  valid: number;
  errors: number;
  duplicates: number;
  warnings: number;
  mode: 'workers' | 'attendance';
  mapping: Record<string, number>;
  summary: string;
}

export interface SavedMapping {
  id: string;
  name: string;
  mode: 'workers' | 'attendance';
  headers: string[];
  mapping: Record<string, number>;
  savedAt: string;
}

export interface AiFinding {
  severity: 'info' | 'warning' | 'danger' | 'success';
  title: string;
  detail: string;
  count?: number;
  samples?: string[];
}

export interface AiAnalysis {
  id: string;
  createdAt: string;
  createdBy: string;
  kind: 'import' | 'history' | 'executive';
  sourceName: string;
  period: string;
  recordCount: number;
  fields: string[];
  criteria: string[];
  findings: AiFinding[];
  warnings: string[];
  limitations: string[];
  summary: string;
}

export interface WorkSchedule {
  id: string;
  name: string;
  start: string; // HH:mm
  end: string; // HH:mm
  days: number[]; // 0 domingo .. 6 sábado
  active: boolean;
}

export interface SystemConfig {
  companyName: string;
  vacationDaysPerYear: number;
  statusColors: Record<string, string>;
  aiProvider: {
    mode: 'local' | 'external';
    endpoint?: string;
    model?: string;
  };
  theme: 'light' | 'dark';
}

export interface SystemAlert {
  id: string;
  type: 'warning' | 'info' | 'danger' | 'success';
  title: string;
  message: string;
  date: string;
}

export interface KpiStats {
  totalWorkers: number;
  scheduledWorkers: number;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  attendanceRate: number;
  workersOnLeave: number;
  // Desglose por estado oficial
  present: number;
  absentWithNotice: number;
  absentWithoutNotice: number;
  late: number;
  permit: number;
  license: number;
  free: number;
  holiday: number;
  vacation: number;
  unregistered: number;
}

export interface SectionStat {
  name: string;
  total: number;
  present: number;
  rate: number;
}

export interface ExportConfig {
  dateRange: 'today' | 'week' | 'month' | 'custom';
  customStart?: string;
  customEnd?: string;
  format: 'pdf' | 'excel' | 'both';
  includeCharts: boolean;
  sections: string[];
}

export type Permission =
  | 'workers:read'
  | 'workers:write'
  | 'attendance:read'
  | 'attendance:write'
  | 'imports:read'
  | 'imports:write'
  | 'ai:read'
  | 'ai:run'
  | 'reports:read'
  | 'reports:export'
  | 'users:manage'
  | 'catalogs:manage'
  | 'audit:read'
  | 'settings:manage'
  | 'backup:manage';
