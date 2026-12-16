
export enum UserRole {
  ADMIN = 'ADMIN',
  SUPERVISOR = 'SUPERVISOR',
  VIEWER = 'VIEWER'
}

export enum AttendanceStatus {
  PRESENT = 'PRESENT',   // Presente
  ABSENT = 'ABSENT',     // Ausente
  LATE = 'LATE',         // Atraso
  LICENSE = 'LICENSE',   // Licencia Médica
  VACATION = 'VACATION', // Vacaciones
  PERMIT = 'PERMIT',     // Permiso
}

export enum AttendanceType {
  VALID = 'VALID',       // Asistencia Válida (Presente, Atraso, Permiso, Vacaciones, Licencia)
  INVALID = 'INVALID',   // Inasistencia (Ausente)
}

export interface AttendanceCatalogItem {
  id: string;
  code: string;
  name: string;
  shortCode: string;
  baseStatus: AttendanceStatus;
  color: string;
  requiresReason: boolean;
  requiresDocument: boolean;
  countsAsAbsence: boolean;
  active: boolean;
  isSystem: boolean;
  sortOrder: number;
}

export interface Worker {
  id: string;
  rut: string;
  name: string;
  section: string;
  department?: string;
  jobTitle: string;
  hireDate: string;
  photo?: string; // Base64
  active: boolean; // Soft delete flag
  shift: 'Mañana' | 'Tarde';
}

export interface AttendanceRecord {
  dateKey: string; // YYYY-MM-DD
  status: AttendanceStatus;
  typeCode?: string;
  section?: string;
  reason?: string;
  comment?: string; // Observaciones / justificación
  documentRef?: string;
  updatedAt: number;
  updatedBy?: string;
}

export interface AttendanceHistoryEntry {
  id: string;
  workerId: string;
  workerRut: string;
  workerName: string;
  dateKey: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'IMPORT' | 'ROLLBACK';
  previousStatus?: AttendanceStatus;
  previousTypeCode?: string;
  previousComment?: string;
  newStatus?: AttendanceStatus;
  newTypeCode?: string;
  newReason?: string;
  newComment?: string;
  newDocumentRef?: string;
  section?: string;
  changedBy?: string;
  source: string;
  changedAt: string;
}

export interface ImportBatchAudit {
  id: string;
  sourceType: string;
  sourceName: string;
  rawExcerpt?: string;
  importedBy?: string;
  acceptedCount: number;
  rejectedCount: number;
  modifiedCount: number;
  createdWorkersCount: number;
  status: 'APPLIED' | 'ROLLED_BACK';
  createdAt: string;
  rolledBackAt?: string;
  rolledBackBy?: string;
}

export interface AttendanceData {
  [workerId: string]: {
    [dateKey: string]: AttendanceRecord;
  };
}

export interface User {
  username: string;
  role: UserRole;
  name: string;
  avatar?: string;
}

export interface SectionItem {
  id: string;
  name: string;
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
  presentCount: number;
  absentCount: number;
  lateCount: number;
  attendanceRate: number;
  workersOnLeave: number;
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
