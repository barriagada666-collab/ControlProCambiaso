-- Migración 0004: Jornadas laborales, Turnos rotativos A/B/C/D (sin TOD),
-- códigos LIB/PE, Feriados oficiales de Chile, Excepciones, Asignaciones e Historial/Auditoría.

-- 1) Ampliar estados base del catálogo y registros para incluir LIB (Descanso) y PC (Pacto Compensatorio)
ALTER TABLE "attendance_types"
  DROP CONSTRAINT IF EXISTS "attendance_types_base_status_check";

ALTER TABLE "attendance_types"
  ADD CONSTRAINT "attendance_types_base_status_check"
  CHECK ("base_status" in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT', 'LIB', 'PC'));

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "is_historical" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "allows_period" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "requires_authorization" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "requires_schedule" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "category" varchar(40) NOT NULL DEFAULT 'Asistencia';

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "statistical_treatment" varchar(40) NOT NULL DEFAULT 'ASISTENCIA_NORMAL';

ALTER TABLE "attendance_types"
  ADD COLUMN IF NOT EXISTS "metadata_config" text NOT NULL DEFAULT '{}';

ALTER TABLE "attendance_records"
  DROP CONSTRAINT IF EXISTS "attendance_status_check";

ALTER TABLE "attendance_records"
  ADD CONSTRAINT "attendance_status_check"
  CHECK ("status" in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT', 'LIB', 'PC'));

-- Renombrar variantes legadas previas para liberar nombres únicos oficiales sin perder referencias históricas
UPDATE "attendance_types" SET "name" = 'Presente (Histórico PRESENT)', "is_historical" = true
  WHERE "code" = 'PRESENT' AND "is_system" = true;
UPDATE "attendance_types" SET "name" = 'Ausente sin aviso (Histórico ABSENT)', "is_historical" = true
  WHERE "code" = 'ABSENT' AND "is_system" = true;
UPDATE "attendance_types" SET "name" = 'Ausente con aviso (Histórico ABSENT_JUSTIFIED)', "is_historical" = true
  WHERE "code" = 'ABSENT_JUSTIFIED' AND "is_system" = true;
UPDATE "attendance_types" SET "name" = 'Licencia médica (Histórico LICENSE)', "is_historical" = true
  WHERE "code" = 'LICENSE' AND "is_system" = true;
UPDATE "attendance_types" SET "name" = 'Vacaciones (Histórico VACATION)', "is_historical" = true
  WHERE "code" = 'VACATION' AND "is_system" = true;
UPDATE "attendance_types" SET "name" = 'Atrasado (Histórico LATE)', "is_historical" = true
  WHERE "code" = 'LATE' AND "is_system" = true;
UPDATE "attendance_types" SET "name" = 'Permiso (Histórico PERMIT)', "is_historical" = true
  WHERE "code" = 'PERMIT' AND "is_system" = true;
UPDATE "attendance_types" SET "is_historical" = true
  WHERE "code" IN ('UNPAID_PERMIT', 'COMMISSION', 'TRAINING', 'SUSPENSION', 'OTHER') AND "is_system" = true;

-- Insertar los 10 códigos oficiales centralizados: AS, AC, LIB, LIC, P, PP, PE, VAC, AT, PC
INSERT INTO "attendance_types" (
  "code", "name", "short_code", "base_status", "category", "statistical_treatment", "color",
  "requires_reason", "requires_document", "counts_as_absence", "is_historical", "allows_period",
  "requires_authorization", "requires_schedule", "metadata_config", "active", "is_system", "sort_order"
) VALUES
  ('AS',  'Ausente sin aviso', 'AS', 'ABSENT', 'Inasistencia', 'INASISTENCIA_SIN_AVISO', '#ef4444', false, false, true, false, false, false, false, '{"historicalVariants":["I","S/A","S/AVISO","ABSENT"]}', true, true, 10),
  ('AC',  'Ausente con aviso', 'AC', 'ABSENT', 'Inasistencia', 'INASISTENCIA_CON_AVISO', '#f59e0b', true, false, true, false, false, false, false, '{"historicalVariants":["C/A","C/AVISO","ABSENT_JUSTIFIED"]}', true, true, 20),
  ('LIB', 'Libre', 'LIB', 'LIB', 'Descanso programado', 'DESCANSO', '#0d9488', false, false, false, false, false, false, false, '{"historicalVariants":["LIBRE","DESCANSO"]}', true, true, 30),
  ('LIC', 'Licencia médica', 'LIC', 'LICENSE', 'Ausencia justificada', 'AUSENCIA_JUSTIFICADA_LIC', '#ec4899', false, true, false, false, true, false, false, '{"historicalVariants":["L","L/C","L/M","LM","LICENSE"],"confidentialMedical":true}', true, true, 40),
  ('P',   'Presente', 'P', 'PRESENT', 'Asistencia', 'ASISTENCIA_NORMAL', '#10b981', false, false, false, false, false, false, true, '{"historicalVariants":["PRESENT","OK"]}', true, true, 50),
  ('PP',  'Presente con retiro anticipado o salida con permiso', 'PP', 'PRESENT', 'Asistencia con incidencia', 'ASISTENCIA_INCIDENCIA_PP', '#06b6d4', true, false, false, false, false, true, true, '{"historicalVariants":["P/P"]}', true, true, 60),
  ('PE',  'Permiso Especial', 'PE', 'PERMIT', 'Permiso especial', 'PERMISO_ESPECIAL', '#8b5cf6', true, true, false, false, true, true, false, '{"initialReasons":["Matrimonio","Fallecimiento de familiar","Nacimiento de hijo o hija"],"historicalVariants":["PERMIT","PA"]}', true, true, 70),
  ('VAC', 'Vacaciones', 'VAC', 'VACATION', 'Ausencia justificada', 'AUSENCIA_JUSTIFICADA_VAC', '#3b82f6', false, false, false, false, true, true, false, '{"historicalVariants":["V","VA","VACATION"]}', true, true, 80),
  ('AT',  'Atrasado', 'AT', 'LATE', 'Asistencia con incidencia', 'ASISTENCIA_INCIDENCIA_AT', '#f97316', false, false, false, false, false, false, true, '{"historicalVariants":["A/T","LATE"]}', true, true, 90),
  ('PC',  'Pacto Compensatorio', 'PC', 'PC', 'Acuerdo compensatorio', 'ACUERDO_COMPENSATORIO', '#6366f1', true, true, false, false, true, true, true, '{"historicalVariants":["PACTO","PACTO COMPENSA"]}', true, true, 100)
ON CONFLICT ("code") DO NOTHING;

-- 2) Respaldar referencias históricas a TOD (si existieran) sin permitirlas en nuevas asignaciones
CREATE TABLE IF NOT EXISTS "legacy_tod_archive" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "worker_id" uuid NOT NULL,
  "worker_rut" varchar(20) NOT NULL,
  "worker_name" varchar(120) NOT NULL,
  "original_value" varchar(40) NOT NULL,
  "archived_at" timestamp with time zone DEFAULT now() NOT NULL
);

INSERT INTO "legacy_tod_archive" ("worker_id", "worker_rut", "worker_name", "original_value")
SELECT "id", "rut", "name", "shift"
FROM "workers"
WHERE upper(trim("shift")) IN ('TOD', 'TURNO_TOD');

UPDATE "workers" SET "shift" = 'Mañana', "updated_at" = now()
WHERE upper(trim("shift")) IN ('TOD', 'TURNO_TOD');

ALTER TABLE "workers"
  DROP CONSTRAINT IF EXISTS "workers_shift_check";

ALTER TABLE "workers"
  ADD COLUMN IF NOT EXISTS "schedule_code" varchar(16) NOT NULL DEFAULT 'MANANA';

ALTER TABLE "workers"
  ADD COLUMN IF NOT EXISTS "rotating_shift_code" varchar(4);

UPDATE "workers"
SET "schedule_code" = CASE lower(trim("shift"))
  WHEN 'tarde' THEN 'TARDE'
  WHEN 'noche' THEN 'NOCHE'
  ELSE 'MANANA'
END;

ALTER TABLE "workers"
  ADD CONSTRAINT "workers_shift_check"
  CHECK ("shift" in ('Mañana', 'Tarde', 'Noche'));

ALTER TABLE "workers"
  DROP CONSTRAINT IF EXISTS "workers_schedule_code_check";

ALTER TABLE "workers"
  ADD CONSTRAINT "workers_schedule_code_check"
  CHECK ("schedule_code" in ('MANANA', 'TARDE', 'NOCHE'));

ALTER TABLE "workers"
  DROP CONSTRAINT IF EXISTS "workers_rotating_shift_check";

ALTER TABLE "workers"
  ADD CONSTRAINT "workers_rotating_shift_check"
  CHECK ("rotating_shift_code" IS NULL OR "rotating_shift_code" in ('A', 'B', 'C', 'D'));

CREATE INDEX IF NOT EXISTS "workers_schedule_idx" ON "workers" USING btree ("schedule_code");
CREATE INDEX IF NOT EXISTS "workers_rotating_shift_idx" ON "workers" USING btree ("rotating_shift_code");

-- 3) Metadatos de jornada nocturna, horas programadas/reales, permisos especiales, pactos PC y normalización histórica
ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "original_code" varchar(30);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "period_end_date" date;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "schedule_code" varchar(16);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "rotating_shift_code" varchar(4);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "scheduled_start_time" varchar(5);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "scheduled_end_time" varchar(5);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "scheduled_minutes" integer;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "worked_minutes" integer;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "actual_start_time" varchar(5);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "actual_end_time" varchar(5);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "late_minutes" integer;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "early_exit_minutes" integer;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "exit_mode" varchar(24);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "crosses_midnight" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "authorized_exception" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "authorized_by" varchar(80);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "notified_by" varchar(120);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "notified_at" varchar(40);

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "is_confidential_medical" boolean NOT NULL DEFAULT false;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "compensatory_data" text;

ALTER TABLE "attendance_history"
  ADD COLUMN IF NOT EXISTS "original_code" varchar(30);

ALTER TABLE "attendance_records"
  DROP CONSTRAINT IF EXISTS "attendance_rotating_shift_check";

ALTER TABLE "attendance_records"
  ADD CONSTRAINT "attendance_rotating_shift_check"
  CHECK ("rotating_shift_code" IS NULL OR "rotating_shift_code" in ('A', 'B', 'C', 'D'));

-- 4) Catálogo maestro de jornadas (únicamente MAÑANA, TARDE, NOCHE)
CREATE TABLE IF NOT EXISTS "work_schedules" (
  "code" varchar(16) PRIMARY KEY NOT NULL,
  "name" varchar(40) NOT NULL,
  "start_time" varchar(5) NOT NULL,
  "end_time" varchar(5) NOT NULL,
  "duration_minutes" integer NOT NULL DEFAULT 480,
  "crosses_midnight" boolean NOT NULL DEFAULT false,
  "enabled" boolean NOT NULL DEFAULT true,
  "color" varchar(20) NOT NULL DEFAULT '#0ea5e9',
  "valid_from" date,
  "valid_to" date,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" varchar(80),
  CONSTRAINT "work_schedules_code_check" CHECK ("code" in ('MANANA', 'TARDE', 'NOCHE'))
);

INSERT INTO "work_schedules" (
  "code", "name", "start_time", "end_time", "duration_minutes", "crosses_midnight", "enabled", "color", "updated_by"
) VALUES
  ('MANANA', 'Mañana', '07:00', '15:00', 480, false, true, '#0ea5e9', 'system'),
  ('TARDE',  'Tarde',  '15:00', '23:00', 480, false, true, '#f59e0b', 'system'),
  ('NOCHE',  'Noche',  '23:00', '07:00', 480, true,  true, '#4338ca', 'system')
ON CONFLICT ("code") DO NOTHING;

-- 5) Configuración semanal y política de feriados independiente por sección
CREATE TABLE IF NOT EXISTS "section_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "section_name" varchar(80) NOT NULL REFERENCES "sections"("name") ON DELETE CASCADE ON UPDATE CASCADE,
  "weekly_matrix" text NOT NULL,
  "holiday_policy" text NOT NULL,
  "valid_from" date,
  "valid_to" date,
  "active" boolean NOT NULL DEFAULT true,
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" varchar(80)
);

CREATE UNIQUE INDEX IF NOT EXISTS "section_schedules_section_uq" ON "section_schedules" USING btree ("section_name");

-- 6) Configuración de Turnos Rotativos A, B, C y D por sección (PROHIBIDO TOD)
CREATE TABLE IF NOT EXISTS "section_shift_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "section_name" varchar(80) NOT NULL REFERENCES "sections"("name") ON DELETE CASCADE ON UPDATE CASCADE,
  "shift_code" varchar(4) NOT NULL,
  "name" varchar(40) NOT NULL,
  "working_days" text NOT NULL DEFAULT '[]',
  "rest_days" text NOT NULL DEFAULT '[]',
  "allowed_schedules" text NOT NULL DEFAULT '[]',
  "rotation_cycle" text NOT NULL DEFAULT '{}',
  "valid_from" date,
  "valid_to" date,
  "active" boolean NOT NULL DEFAULT true,
  "notes" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" varchar(80),
  CONSTRAINT "section_shift_configs_code_check" CHECK ("shift_code" in ('A', 'B', 'C', 'D'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "section_shift_configs_sec_code_uq"
  ON "section_shift_configs" USING btree ("section_name", "shift_code");

-- 7) Asignaciones individuales e historial de vigencia por trabajador
CREATE TABLE IF NOT EXISTS "worker_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "worker_id" uuid NOT NULL REFERENCES "workers"("id") ON DELETE CASCADE,
  "section_name" varchar(80) NOT NULL,
  "shift_code" varchar(4),
  "schedule_code" varchar(16) NOT NULL DEFAULT 'MANANA',
  "working_days" text NOT NULL DEFAULT '[]',
  "rest_days" text NOT NULL DEFAULT '[]',
  "valid_from" date NOT NULL,
  "valid_to" date,
  "is_exception" boolean NOT NULL DEFAULT false,
  "authorized_by" varchar(80),
  "reason" text,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" varchar(80),
  CONSTRAINT "worker_assignments_shift_check" CHECK ("shift_code" IS NULL OR "shift_code" in ('A', 'B', 'C', 'D')),
  CONSTRAINT "worker_assignments_schedule_check" CHECK ("schedule_code" in ('MANANA', 'TARDE', 'NOCHE'))
);

CREATE INDEX IF NOT EXISTS "worker_assignments_worker_idx"
  ON "worker_assignments" USING btree ("worker_id", "valid_from");

-- 8) Feriados oficiales de Chile por año y alcance territorial
CREATE TABLE IF NOT EXISTS "chilean_holidays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "date_key" date NOT NULL,
  "year" integer NOT NULL,
  "name" varchar(160) NOT NULL,
  "holiday_type" varchar(24) NOT NULL,
  "territorial_scope" varchar(120) NOT NULL DEFAULT 'Nacional',
  "irrenunciable" boolean NOT NULL DEFAULT false,
  "movable" boolean NOT NULL DEFAULT false,
  "source" varchar(160) NOT NULL,
  "source_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chilean_holidays_type_check" CHECK ("holiday_type" in ('NACIONAL', 'IRRENUNCIABLE', 'REGIONAL', 'COMUNAL', 'TRASLADABLE', 'ESPECIAL'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "chilean_holidays_date_scope_name_uq"
  ON "chilean_holidays" USING btree ("date_key", "territorial_scope", "name");
CREATE INDEX IF NOT EXISTS "chilean_holidays_year_idx"
  ON "chilean_holidays" USING btree ("year", "date_key");

-- 9) Excepciones por fecha (sección o trabajador individual, con resguardo legal)
CREATE TABLE IF NOT EXISTS "schedule_exceptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "date_key" date NOT NULL,
  "scope" varchar(16) NOT NULL,
  "section_name" varchar(80),
  "worker_id" uuid REFERENCES "workers"("id") ON DELETE CASCADE,
  "work_status" varchar(16) NOT NULL,
  "allowed_schedules" text NOT NULL DEFAULT '[]',
  "shift_code" varchar(4),
  "reason" text NOT NULL,
  "legal_warning_ack" boolean NOT NULL DEFAULT false,
  "authorized_by" varchar(80) NOT NULL,
  "valid_from" date,
  "valid_to" date,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "schedule_exceptions_scope_check" CHECK ("scope" in ('SECTION', 'WORKER')),
  CONSTRAINT "schedule_exceptions_work_status_check" CHECK ("work_status" in ('WORKS', 'RESTS')),
  CONSTRAINT "schedule_exceptions_shift_check" CHECK ("shift_code" IS NULL OR "shift_code" in ('A', 'B', 'C', 'D'))
);

CREATE INDEX IF NOT EXISTS "schedule_exceptions_date_idx"
  ON "schedule_exceptions" USING btree ("date_key", "section_name");

-- 10) Bitácora auditable de configuración de jornadas, turnos, feriados y excepciones
CREATE TABLE IF NOT EXISTS "configuration_audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "entity_type" varchar(40) NOT NULL,
  "entity_id" varchar(120) NOT NULL,
  "section_name" varchar(80),
  "action" varchar(24) NOT NULL,
  "previous_json" text,
  "new_json" text,
  "reason" text,
  "changed_by" varchar(80),
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "config_audit_changed_at_idx"
  ON "configuration_audit_logs" USING btree ("changed_at");
