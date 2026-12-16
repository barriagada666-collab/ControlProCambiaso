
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
  color?: string;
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


export type MenuRouteId =
  | 'inicio'
  | 'calendario'
  | 'trabajadores'
  | 'importacion'
  | 'informes'
  | 'mantenedores'
  | 'administracion';

export interface AppUserItem {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SystemParameters {
  minAttendanceThreshold: number;
  maxConsecutiveAbsences: number;
  workingDays: number[];
  defaultShift: 'Mañana' | 'Tarde';
}

export type RolePermissionsMap = Record<UserRole, MenuRouteId[]>;

export type AiConnectionStatus =
  | 'UNCONFIGURED'
  | 'PENDING_TEST'
  | 'CONNECTED'
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'ERROR';

export interface AiConfigSummary {
  provider: string;
  model: string;
  endpointUrl: string;
  enabled: boolean;
  hasApiKey: boolean;
  keyHint: string | null;
  lastStatus: AiConnectionStatus;
  lastLatencyMs: number | null;
  lastTestedAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface SubqTestResult {
  ok: boolean;
  status: AiConnectionStatus;
  httpStatus?: number;
  model: string;
  modelAvailable: boolean;
  availableModels: string[];
  latencyMs: number;
  message: string;
  sampleReply?: string;
  checkedAt: string;
}

export interface SubqExtractedRecord {
  workerName: string;
  rut: string;
  section: string;
  date: string;
  dateStart: string;
  dateEnd: string;
  typeCode: string;
  typeName: string;
  status: string;
  reason: string;
  observations: string;
  documentRef: string;
  missingInfo: string[];
  confidence: number;
}

export interface SubqParseResponse {
  engine: 'subq';
  model: string;
  latencyMs: number;
  records: SubqExtractedRecord[];
  rawJson: unknown;
  warnings: string[];
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

export interface AdminAuditSummary {
  changes: AttendanceHistoryEntry[];
  batches: ImportBatchAudit[];
}
