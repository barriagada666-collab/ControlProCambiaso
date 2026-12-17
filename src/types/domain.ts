
export enum UserRole {
  ADMIN = 'ADMIN',
  SUPERVISOR = 'SUPERVISOR',
  VIEWER = 'VIEWER'
}

export enum AttendanceStatus {
  PRESENT = 'PRESENT',   // Presente
  ABSENT = 'ABSENT',     // Inasistencia
  LATE = 'LATE',         // Atraso
  LICENSE = 'LICENSE',   // Licencia Médica
  VACATION = 'VACATION', // Vacaciones
  PERMIT = 'PERMIT',     // Permiso
  LIB = 'LIB',           // Libre / Descanso (NUNCA es inasistencia)
  PC = 'PC',             // Pacto Compensatorio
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
  category?: string;
  statisticalTreatment?: string;
  color: string;
  requiresReason: boolean;
  requiresDocument: boolean;
  countsAsAbsence: boolean;
  isHistorical?: boolean;
  allowsPeriod?: boolean;
  requiresAuthorization?: boolean;
  requiresSchedule?: boolean;
  metadataConfig?: string;
  active: boolean;
  isSystem: boolean;
  sortOrder: number;
}

export type WorkScheduleCode = 'MANANA' | 'TARDE' | 'NOCHE';
export type RotatingShiftCode = 'A' | 'B' | 'C' | 'D';
export type ChileanHolidayType = 'NACIONAL' | 'IRRENUNCIABLE' | 'REGIONAL' | 'COMUNAL' | 'TRASLADABLE' | 'ESPECIAL';
export type HolidayWorkMode = 'NO_WORK' | 'WORK_ALL' | 'MORNING_ONLY' | 'MORNING_AFTERNOON' | 'ALL_SHIFTS' | 'CUSTOM';

export interface WorkScheduleConfig {
  code: WorkScheduleCode;
  name: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  crossesMidnight: boolean;
  enabled: boolean;
  color: string;
  validFrom: string | null;
  validTo: string | null;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface DayScheduleMatrixCell {
  morning: boolean;
  afternoon: boolean;
  night: boolean;
  isRestDay: boolean;
}

export type WeeklyScheduleMatrix = Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', DayScheduleMatrixCell>;

export interface SectionHolidayPolicy {
  mode: HolidayWorkMode;
  morning: boolean;
  afternoon: boolean;
  night: boolean;
  customNote?: string;
}

export interface SectionScheduleConfig {
  id: string;
  sectionName: string;
  weeklyMatrix: WeeklyScheduleMatrix;
  holidayPolicy: SectionHolidayPolicy;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  notes: string | null;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface SectionShiftConfig {
  id: string;
  sectionName: string;
  shiftCode: RotatingShiftCode;
  name: string;
  workingDays: number[];
  restDays: number[];
  allowedSchedules: WorkScheduleCode[];
  rotationCycle: {
    cycleDays: number;
    sequence: (WorkScheduleCode | 'LIB')[];
    workDaysCount: number;
    restDaysCount: number;
    notes?: string;
  };
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  notes: string | null;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface WorkerAssignmentItem {
  id: string;
  workerId: string;
  sectionName: string;
  shiftCode: RotatingShiftCode | null;
  scheduleCode: WorkScheduleCode;
  workingDays: number[];
  restDays: number[];
  validFrom: string;
  validTo: string | null;
  isException: boolean;
  authorizedBy: string | null;
  reason: string | null;
  active: boolean;
  createdAt: string;
  createdBy: string | null;
}

export interface ChileanHolidayItem {
  id: string;
  dateKey: string;
  year: number;
  name: string;
  holidayType: ChileanHolidayType;
  territorialScope: string;
  irrenunciable: boolean;
  movable: boolean;
  source: string;
  sourceUpdatedAt: string;
}

export interface ScheduleExceptionItem {
  id: string;
  dateKey: string;
  scope: 'SECTION' | 'WORKER';
  sectionName: string | null;
  workerId: string | null;
  workStatus: 'WORKS' | 'RESTS';
  allowedSchedules: WorkScheduleCode[];
  shiftCode: RotatingShiftCode | null;
  reason: string;
  legalWarningAck: boolean;
  authorizedBy: string;
  validFrom: string | null;
  validTo: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConfigurationAuditEntry {
  id: string;
  entityType: string;
  entityId: string;
  sectionName: string | null;
  action: string;
  previousConfig: unknown;
  newConfig: unknown;
  reason: string | null;
  changedBy: string | null;
  changedAt: string;
}

export interface PlanningBootstrapPayload {
  workSchedules: WorkScheduleConfig[];
  sectionSchedules: SectionScheduleConfig[];
  shiftConfigs: SectionShiftConfig[];
  holidays: ChileanHolidayItem[];
  exceptions: ScheduleExceptionItem[];
  assignments: WorkerAssignmentItem[];
  auditLogs: ConfigurationAuditEntry[];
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
  shift: 'Mañana' | 'Tarde' | 'Noche';
  scheduleCode?: WorkScheduleCode;
  rotatingShiftCode?: RotatingShiftCode | null;
}

export interface CompensatoryAgreementData {
  agreementDate?: string;
  compensablePeriod?: string;
  compensationDate?: string;
  agreedHours?: number;
  conditions?: string;
  fulfillmentStatus?: 'PENDIENTE' | 'PARCIAL' | 'CUMPLIDO' | 'ANULADO';
}

export interface AttendanceRecord {
  dateKey: string; // YYYY-MM-DD
  status: AttendanceStatus;
  typeCode?: string;
  originalCode?: string;
  section?: string;
  reason?: string;
  comment?: string; // Observaciones / justificación
  documentRef?: string;
  scheduleCode?: WorkScheduleCode;
  rotatingShiftCode?: RotatingShiftCode | null;
  periodEndDate?: string;
  scheduledStartTime?: string;
  scheduledEndTime?: string;
  scheduledMinutes?: number;
  workedMinutes?: number;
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
  isConfidentialMedical?: boolean;
  compensatoryData?: CompensatoryAgreementData;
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
  defaultShift: 'Mañana' | 'Tarde' | 'Noche';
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
  scheduleCode?: string;
  shiftCode?: string;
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
  promptChars?: number;
  truncatedPrompt?: boolean;
  cached?: boolean;
  records: SubqExtractedRecord[];
  codeMap?: Record<string, string>;
  rawJson: unknown;
  warnings: string[];
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}

export interface AdminConfigAuditEntry {
  id: string;
  entityType: string;
  entityId: string;
  sectionName: string | null;
  action: string;
  reason: string | null;
  changedBy: string | null;
  changedAt: string;
}

export interface AdminAuditSummary {
  changes: AttendanceHistoryEntry[];
  batches: ImportBatchAudit[];
  configChanges?: AdminConfigAuditEntry[];
}
