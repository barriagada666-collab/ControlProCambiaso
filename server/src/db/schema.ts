import { sql } from 'drizzle-orm';
import {
  boolean, check, date, index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';

/** Catálogo de secciones / áreas de la empresa con color único consistente. */
export const sections = pgTable('sections', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  color: varchar('color', { length: 20 }).notNull().default('#0284c7'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('sections_name_uq').on(table.name),
  uniqueIndex('sections_name_lower_uq').on(sql`lower(${table.name})`),
]);

/** Catálogo administrable de novedades de asistencia e inasistencia. */
export const attendanceTypes = pgTable('attendance_types', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 30 }).notNull(),
  name: varchar('name', { length: 80 }).notNull(),
  shortCode: varchar('short_code', { length: 8 }).notNull(),
  baseStatus: varchar('base_status', { length: 20 }).notNull(),
  color: varchar('color', { length: 20 }).notNull().default('#64748b'),
  requiresReason: boolean('requires_reason').notNull().default(false),
  requiresDocument: boolean('requires_document').notNull().default(false),
  countsAsAbsence: boolean('counts_as_absence').notNull().default(false),
  isHistorical: boolean('is_historical').notNull().default(false),
  allowsPeriod: boolean('allows_period').notNull().default(false),
  requiresAuthorization: boolean('requires_authorization').notNull().default(false),
  requiresSchedule: boolean('requires_schedule').notNull().default(false),
  category: varchar('category', { length: 40 }).notNull().default('Asistencia'),
  statisticalTreatment: varchar('statistical_treatment', { length: 40 }).notNull().default('ASISTENCIA_NORMAL'),
  metadataConfig: text('metadata_config').notNull().default('{}'),
  active: boolean('active').notNull().default(true),
  isSystem: boolean('is_system').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(100),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('attendance_types_code_uq').on(table.code),
  uniqueIndex('attendance_types_name_lower_uq').on(sql`lower(${table.name})`),
  check('attendance_types_base_status_check', sql`${table.baseStatus} in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT', 'LIB', 'PC')`),
]);

/** Trabajadores. */
export const workers = pgTable('workers', {
  id: uuid('id').defaultRandom().primaryKey(),
  rut: varchar('rut', { length: 20 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  section: varchar('section', { length: 80 })
    .notNull()
    .references(() => sections.name, { onDelete: 'restrict', onUpdate: 'cascade' }),
  department: varchar('department', { length: 80 }).notNull().default(''),
  jobTitle: varchar('job_title', { length: 80 }).notNull().default(''),
  hireDate: date('hire_date').notNull(),
  photo: text('photo'),
  active: boolean('active').notNull().default(true),
  shift: varchar('shift', { length: 10 }).notNull().default('Mañana'),
  scheduleCode: varchar('schedule_code', { length: 16 }).notNull().default('MANANA'),
  rotatingShiftCode: varchar('rotating_shift_code', { length: 4 }),
  /** Eliminación lógica: el registro se conserva pero deja de ser operativo. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('workers_rut_uq').on(table.rut),
  index('workers_deleted_at_idx').on(table.deletedAt),
  index('workers_section_idx').on(table.section),
  index('workers_active_idx').on(table.active),
  index('workers_active_name_idx').on(table.active, table.name),
  index('workers_active_section_idx').on(table.active, table.section),
  index('workers_schedule_idx').on(table.scheduleCode),
  index('workers_rotating_shift_idx').on(table.rotatingShiftCode),
  check('workers_shift_check', sql`${table.shift} in ('Mañana', 'Tarde', 'Noche')`),
  check('workers_schedule_code_check', sql`${table.scheduleCode} in ('MANANA', 'TARDE', 'NOCHE')`),
  check('workers_rotating_shift_check', sql`${table.rotatingShiftCode} IS NULL OR ${table.rotatingShiftCode} in ('A', 'B', 'C', 'D')`),
  check('workers_hire_date_check', sql`${table.hireDate} >= DATE '1900-01-01'`),
]);

/** Registros de asistencia: uno por trabajador y día. */
export const attendanceRecords = pgTable('attendance_records', {
  id: uuid('id').defaultRandom().primaryKey(),
  workerId: uuid('worker_id').notNull().references(() => workers.id, { onDelete: 'cascade' }),
  dateKey: date('date_key').notNull(),
  status: varchar('status', { length: 20 }).notNull(),
  typeCode: varchar('type_code', { length: 30 })
    .references(() => attendanceTypes.code, { onDelete: 'restrict', onUpdate: 'cascade' }),
  section: varchar('section', { length: 80 }),
  reason: text('reason'),
  comment: text('comment'),
  documentRef: text('document_ref'),
  originalCode: varchar('original_code', { length: 30 }),
  periodEndDate: date('period_end_date'),
  scheduleCode: varchar('schedule_code', { length: 16 }),
  rotatingShiftCode: varchar('rotating_shift_code', { length: 4 }),
  scheduledStartTime: varchar('scheduled_start_time', { length: 5 }),
  scheduledEndTime: varchar('scheduled_end_time', { length: 5 }),
  scheduledMinutes: integer('scheduled_minutes'),
  workedMinutes: integer('worked_minutes'),
  actualStartTime: varchar('actual_start_time', { length: 5 }),
  actualEndTime: varchar('actual_end_time', { length: 5 }),
  lateMinutes: integer('late_minutes'),
  earlyExitMinutes: integer('early_exit_minutes'),
  exitMode: varchar('exit_mode', { length: 24 }),
  crossesMidnight: boolean('crosses_midnight').notNull().default(false),
  authorizedException: boolean('authorized_exception').notNull().default(false),
  authorizedBy: varchar('authorized_by', { length: 80 }),
  notifiedBy: varchar('notified_by', { length: 120 }),
  notifiedAt: varchar('notified_at', { length: 40 }),
  isConfidentialMedical: boolean('is_confidential_medical').notNull().default(false),
  compensatoryData: text('compensatory_data'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
}, table => [
  uniqueIndex('attendance_worker_date_uq').on(table.workerId, table.dateKey),
  index('attendance_date_idx').on(table.dateKey),
  index('attendance_date_status_idx').on(table.dateKey, table.status),
  index('attendance_type_code_idx').on(table.typeCode),
  check('attendance_status_check', sql`${table.status} in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT', 'LIB', 'PC')`),
  check('attendance_rotating_shift_check', sql`${table.rotatingShiftCode} IS NULL OR ${table.rotatingShiftCode} in ('A', 'B', 'C', 'D')`),
]);

/** Bitácora de cambios en asistencia para trazabilidad por celda y fecha. */
export const attendanceHistory = pgTable('attendance_history', {
  id: uuid('id').defaultRandom().primaryKey(),
  workerId: uuid('worker_id').notNull(),
  workerRut: varchar('worker_rut', { length: 20 }).notNull().default(''),
  workerName: varchar('worker_name', { length: 120 }).notNull().default(''),
  dateKey: date('date_key').notNull(),
  action: varchar('action', { length: 20 }).notNull(),
  previousStatus: varchar('previous_status', { length: 20 }),
  previousTypeCode: varchar('previous_type_code', { length: 30 }),
  previousComment: text('previous_comment'),
  newStatus: varchar('new_status', { length: 20 }),
  newTypeCode: varchar('new_type_code', { length: 30 }),
  newReason: text('new_reason'),
  newComment: text('new_comment'),
  newDocumentRef: text('new_document_ref'),
  originalCode: varchar('original_code', { length: 30 }),
  section: varchar('section', { length: 80 }),
  changedBy: varchar('changed_by', { length: 80 }),
  source: varchar('source', { length: 30 }).notNull().default('MANUAL'),
  changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('attendance_history_worker_date_idx').on(table.workerId, table.dateKey, table.changedAt),
  index('attendance_history_changed_at_idx').on(table.changedAt),
]);

/** Auditoría de lotes importados con snapshot para rollback controlado. */
export const importBatches = pgTable('import_batches', {
  id: uuid('id').defaultRandom().primaryKey(),
  sourceType: varchar('source_type', { length: 30 }).notNull(),
  sourceName: varchar('source_name', { length: 200 }).notNull(),
  rawExcerpt: text('raw_excerpt'),
  importedBy: varchar('imported_by', { length: 80 }),
  acceptedCount: integer('accepted_count').notNull().default(0),
  rejectedCount: integer('rejected_count').notNull().default(0),
  modifiedCount: integer('modified_count').notNull().default(0),
  createdWorkersCount: integer('created_workers_count').notNull().default(0),
  status: varchar('status', { length: 20 }).notNull().default('APPLIED'),
  snapshotJson: text('snapshot_json').notNull().default('{}'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  rolledBackAt: timestamp('rolled_back_at', { withTimezone: true }),
  rolledBackBy: varchar('rolled_back_by', { length: 80 }),
}, table => [
  index('import_batches_created_at_idx').on(table.createdAt),
  check('import_batches_status_check', sql`${table.status} in ('APPLIED', 'ROLLED_BACK')`),
]);

/** Usuarios administrables del sistema. */
export const appUsers = pgTable('app_users', {
  id: uuid('id').defaultRandom().primaryKey(),
  username: varchar('username', { length: 80 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  role: varchar('role', { length: 20 }).notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('app_users_username_lower_uq').on(sql`lower(${table.username})`),
  check('app_users_role_check', sql`${table.role} in ('ADMIN', 'SUPERVISOR', 'VIEWER')`),
]);

/** Parámetros del sistema, motivos frecuentes y matriz de permisos por rol. */
export const appParameters = pgTable('app_parameters', {
  key: varchar('key', { length: 60 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
});

/** Configuración cifrada de motores IA externos (SubQ Savant 1.4). */
export const aiIntegrations = pgTable('ai_integrations', {
  provider: varchar('provider', { length: 40 }).primaryKey(),
  model: varchar('model', { length: 80 }).notNull().default('subq-savant-1.4'),
  endpointUrl: varchar('endpoint_url', { length: 255 }).notNull().default('https://api.subq.ai/v1'),
  encryptedApiKey: text('encrypted_api_key'),
  keyHint: varchar('key_hint', { length: 32 }),
  enabled: boolean('enabled').notNull().default(true),
  lastStatus: varchar('last_status', { length: 40 }).notNull().default('UNCONFIGURED'),
  lastLatencyMs: integer('last_latency_ms'),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastError: text('last_error'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
});

/** Catálogo de jornadas disponibles: únicamente MANANA, TARDE y NOCHE. */
export const workSchedules = pgTable('work_schedules', {
  code: varchar('code', { length: 16 }).primaryKey(),
  name: varchar('name', { length: 40 }).notNull(),
  startTime: varchar('start_time', { length: 5 }).notNull(),
  endTime: varchar('end_time', { length: 5 }).notNull(),
  durationMinutes: integer('duration_minutes').notNull().default(480),
  crossesMidnight: boolean('crosses_midnight').notNull().default(false),
  enabled: boolean('enabled').notNull().default(true),
  color: varchar('color', { length: 20 }).notNull().default('#0ea5e9'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
}, table => [
  check('work_schedules_code_check', sql`${table.code} in ('MANANA', 'TARDE', 'NOCHE')`),
]);

/** Configuración semanal y política de feriados independiente por sección. */
export const sectionSchedules = pgTable('section_schedules', {
  id: uuid('id').defaultRandom().primaryKey(),
  sectionName: varchar('section_name', { length: 80 })
    .notNull()
    .references(() => sections.name, { onDelete: 'cascade', onUpdate: 'cascade' }),
  weeklyMatrix: text('weekly_matrix').notNull(),
  holidayPolicy: text('holiday_policy').notNull(),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  active: boolean('active').notNull().default(true),
  notes: text('notes'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
}, table => [
  uniqueIndex('section_schedules_section_uq').on(table.sectionName),
]);

/** Configuración independiente de Turnos Rotativos A, B, C y D por sección (PROHIBIDO TOD). */
export const sectionShiftConfigs = pgTable('section_shift_configs', {
  id: uuid('id').defaultRandom().primaryKey(),
  sectionName: varchar('section_name', { length: 80 })
    .notNull()
    .references(() => sections.name, { onDelete: 'cascade', onUpdate: 'cascade' }),
  shiftCode: varchar('shift_code', { length: 4 }).notNull(),
  name: varchar('name', { length: 40 }).notNull(),
  workingDays: text('working_days').notNull().default('[]'),
  restDays: text('rest_days').notNull().default('[]'),
  allowedSchedules: text('allowed_schedules').notNull().default('[]'),
  rotationCycle: text('rotation_cycle').notNull().default('{}'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  active: boolean('active').notNull().default(true),
  notes: text('notes'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
}, table => [
  uniqueIndex('section_shift_configs_sec_code_uq').on(table.sectionName, table.shiftCode),
  check('section_shift_configs_code_check', sql`${table.shiftCode} in ('A', 'B', 'C', 'D')`),
]);

/** Historial de asignaciones individuales y excepciones vigentes de cada trabajador. */
export const workerAssignments = pgTable('worker_assignments', {
  id: uuid('id').defaultRandom().primaryKey(),
  workerId: uuid('worker_id').notNull().references(() => workers.id, { onDelete: 'cascade' }),
  sectionName: varchar('section_name', { length: 80 }).notNull(),
  shiftCode: varchar('shift_code', { length: 4 }),
  scheduleCode: varchar('schedule_code', { length: 16 }).notNull().default('MANANA'),
  workingDays: text('working_days').notNull().default('[]'),
  restDays: text('rest_days').notNull().default('[]'),
  validFrom: date('valid_from').notNull(),
  validTo: date('valid_to'),
  isException: boolean('is_exception').notNull().default(false),
  authorizedBy: varchar('authorized_by', { length: 80 }),
  reason: text('reason'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: varchar('created_by', { length: 80 }),
}, table => [
  index('worker_assignments_worker_idx').on(table.workerId, table.validFrom),
  check('worker_assignments_shift_check', sql`${table.shiftCode} IS NULL OR ${table.shiftCode} in ('A', 'B', 'C', 'D')`),
  check('worker_assignments_schedule_check', sql`${table.scheduleCode} in ('MANANA', 'TARDE', 'NOCHE')`),
]);

/** Feriados oficiales de Chile con procedencia, alcance territorial y condición de irrenunciable. */
export const chileanHolidays = pgTable('chilean_holidays', {
  id: uuid('id').defaultRandom().primaryKey(),
  dateKey: date('date_key').notNull(),
  year: integer('year').notNull(),
  name: varchar('name', { length: 160 }).notNull(),
  holidayType: varchar('holiday_type', { length: 24 }).notNull(),
  territorialScope: varchar('territorial_scope', { length: 120 }).notNull().default('Nacional'),
  irrenunciable: boolean('irrenunciable').notNull().default(false),
  movable: boolean('movable').notNull().default(false),
  source: varchar('source', { length: 160 }).notNull(),
  sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('chilean_holidays_date_scope_name_uq').on(table.dateKey, table.territorialScope, table.name),
  index('chilean_holidays_year_idx').on(table.year, table.dateKey),
  check('chilean_holidays_type_check', sql`${table.holidayType} in ('NACIONAL', 'IRRENUNCIABLE', 'REGIONAL', 'COMUNAL', 'TRASLADABLE', 'ESPECIAL')`),
]);

/** Excepciones puntuales por fecha para sección o trabajador autorizado. */
export const scheduleExceptions = pgTable('schedule_exceptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  dateKey: date('date_key').notNull(),
  scope: varchar('scope', { length: 16 }).notNull(),
  sectionName: varchar('section_name', { length: 80 }),
  workerId: uuid('worker_id').references(() => workers.id, { onDelete: 'cascade' }),
  workStatus: varchar('work_status', { length: 16 }).notNull(),
  allowedSchedules: text('allowed_schedules').notNull().default('[]'),
  shiftCode: varchar('shift_code', { length: 4 }),
  reason: text('reason').notNull(),
  legalWarningAck: boolean('legal_warning_ack').notNull().default(false),
  authorizedBy: varchar('authorized_by', { length: 80 }).notNull(),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('schedule_exceptions_date_idx').on(table.dateKey, table.sectionName),
  index('schedule_exceptions_worker_id_idx').on(table.workerId),
  check('schedule_exceptions_scope_check', sql`${table.scope} in ('SECTION', 'WORKER')`),
  check('schedule_exceptions_work_status_check', sql`${table.workStatus} in ('WORKS', 'RESTS')`),
  check('schedule_exceptions_shift_check', sql`${table.shiftCode} IS NULL OR ${table.shiftCode} in ('A', 'B', 'C', 'D')`),
]);

/** Auditoría de configuraciones de jornadas, turnos, feriados y excepciones. */
export const configurationAuditLogs = pgTable('configuration_audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  entityType: varchar('entity_type', { length: 40 }).notNull(),
  entityId: varchar('entity_id', { length: 120 }).notNull(),
  sectionName: varchar('section_name', { length: 80 }),
  action: varchar('action', { length: 24 }).notNull(),
  previousJson: text('previous_json'),
  newJson: text('new_json'),
  reason: text('reason'),
  changedBy: varchar('changed_by', { length: 80 }),
  changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('config_audit_changed_at_idx').on(table.changedAt),
]);

/** Respaldo previo a eliminaciones de trabajadores: permite auditar y restaurar operaciones destructivas. */
export const workerDeletionBackups = pgTable('worker_deletion_backups', {
  id: uuid('id').defaultRandom().primaryKey(),
  batchId: varchar('batch_id', { length: 40 }).notNull(),
  workerId: uuid('worker_id').notNull(),
  workerRut: varchar('worker_rut', { length: 20 }).notNull(),
  workerName: varchar('worker_name', { length: 120 }).notNull(),
  sectionName: varchar('section_name', { length: 80 }),
  mode: varchar('mode', { length: 16 }).notNull(),
  payloadJson: text('payload_json').notNull(),
  reason: text('reason'),
  requestedBy: varchar('requested_by', { length: 80 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  restoredAt: timestamp('restored_at', { withTimezone: true }),
  restoredBy: varchar('restored_by', { length: 80 }),
}, table => [
  index('worker_deletion_backups_batch_idx').on(table.batchId),
  index('worker_deletion_backups_worker_idx').on(table.workerId),
  index('worker_deletion_backups_created_idx').on(table.createdAt),
  check('worker_deletion_backups_mode_check', sql`${table.mode} in ('LOGICAL', 'PHYSICAL')`),
]);

/** Archivo histórico de referencias heredadas al turno TOD migradas en 0004 sin permitir nuevas asignaciones. */
export const legacyTodArchive = pgTable('legacy_tod_archive', {
  id: uuid('id').defaultRandom().primaryKey(),
  sourceTable: varchar('source_table', { length: 40 }).notNull(),
  sourceId: varchar('source_id', { length: 80 }).notNull(),
  originalShift: varchar('original_shift', { length: 30 }).notNull(),
  archivedAt: timestamp('archived_at', { withTimezone: true }).notNull().defaultNow(),
});

export type SectionRow = typeof sections.$inferSelect;
export type AttendanceTypeRow = typeof attendanceTypes.$inferSelect;
export type NewAttendanceTypeRow = typeof attendanceTypes.$inferInsert;
export type WorkerRow = typeof workers.$inferSelect;
export type NewWorkerRow = typeof workers.$inferInsert;
export type AttendanceRow = typeof attendanceRecords.$inferSelect;
export type NewAttendanceRow = typeof attendanceRecords.$inferInsert;
export type AttendanceHistoryRow = typeof attendanceHistory.$inferSelect;
export type ImportBatchRow = typeof importBatches.$inferSelect;
export type AppUserRow = typeof appUsers.$inferSelect;
export type AppParameterRow = typeof appParameters.$inferSelect;
export type AiIntegrationRow = typeof aiIntegrations.$inferSelect;
export type WorkScheduleRow = typeof workSchedules.$inferSelect;
export type SectionScheduleRow = typeof sectionSchedules.$inferSelect;
export type SectionShiftConfigRow = typeof sectionShiftConfigs.$inferSelect;
export type WorkerAssignmentRow = typeof workerAssignments.$inferSelect;
export type ChileanHolidayRow = typeof chileanHolidays.$inferSelect;
export type ScheduleExceptionRow = typeof scheduleExceptions.$inferSelect;
export type ConfigurationAuditRow = typeof configurationAuditLogs.$inferSelect;
export type WorkerDeletionBackupRow = typeof workerDeletionBackups.$inferSelect;
