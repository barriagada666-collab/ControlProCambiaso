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
  active: boolean('active').notNull().default(true),
  isSystem: boolean('is_system').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(100),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('attendance_types_code_uq').on(table.code),
  uniqueIndex('attendance_types_name_lower_uq').on(sql`lower(${table.name})`),
  check('attendance_types_base_status_check', sql`${table.baseStatus} in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT')`),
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
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('workers_rut_uq').on(table.rut),
  index('workers_section_idx').on(table.section),
  index('workers_active_idx').on(table.active),
  index('workers_active_name_idx').on(table.active, table.name),
  index('workers_active_section_idx').on(table.active, table.section),
  check('workers_shift_check', sql`${table.shift} in ('Mañana', 'Tarde')`),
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
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
}, table => [
  uniqueIndex('attendance_worker_date_uq').on(table.workerId, table.dateKey),
  index('attendance_date_idx').on(table.dateKey),
  index('attendance_date_status_idx').on(table.dateKey, table.status),
  index('attendance_type_code_idx').on(table.typeCode),
  check('attendance_status_check', sql`${table.status} in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT')`),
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
