import { sql } from 'drizzle-orm';
import {
  boolean, check, date, index, pgTable, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';

/** Catálogo de secciones / áreas de la empresa. */
export const sections = pgTable('sections', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('sections_name_uq').on(table.name),
  uniqueIndex('sections_name_lower_uq').on(sql`lower(${table.name})`),
]);

/** Trabajadores. */
export const workers = pgTable('workers', {
  id: uuid('id').defaultRandom().primaryKey(),
  rut: varchar('rut', { length: 20 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  section: varchar('section', { length: 80 })
    .notNull()
    .references(() => sections.name, { onDelete: 'restrict', onUpdate: 'cascade' }),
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
  comment: text('comment'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: varchar('updated_by', { length: 80 }),
}, table => [
  uniqueIndex('attendance_worker_date_uq').on(table.workerId, table.dateKey),
  index('attendance_date_idx').on(table.dateKey),
  index('attendance_date_status_idx').on(table.dateKey, table.status),
  check('attendance_status_check', sql`${table.status} in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT')`),
]);

export type SectionRow = typeof sections.$inferSelect;
export type WorkerRow = typeof workers.$inferSelect;
export type NewWorkerRow = typeof workers.$inferInsert;
export type AttendanceRow = typeof attendanceRecords.$inferSelect;
export type NewAttendanceRow = typeof attendanceRecords.$inferInsert;
