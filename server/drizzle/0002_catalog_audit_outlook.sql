-- Migración 0002: departamento en trabajadores, catálogo configurable de novedades,
-- campos enriquecidos en asistencia (motivo, documento, sección, tipo),
-- historial de cambios y lotes de importación con snapshot para rollback.

ALTER TABLE "workers"
  ADD COLUMN IF NOT EXISTS "department" varchar(80) NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS "attendance_types" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(30) NOT NULL,
  "name" varchar(80) NOT NULL,
  "short_code" varchar(8) NOT NULL,
  "base_status" varchar(20) NOT NULL,
  "color" varchar(20) NOT NULL DEFAULT '#64748b',
  "requires_reason" boolean NOT NULL DEFAULT false,
  "requires_document" boolean NOT NULL DEFAULT false,
  "counts_as_absence" boolean NOT NULL DEFAULT false,
  "active" boolean NOT NULL DEFAULT true,
  "is_system" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 100,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "attendance_types_base_status_check"
    CHECK ("base_status" in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_types_code_uq"
  ON "attendance_types" USING btree ("code");
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_types_name_lower_uq"
  ON "attendance_types" USING btree (lower("name"));

INSERT INTO "attendance_types" (
  "code", "name", "short_code", "base_status", "color",
  "requires_reason", "requires_document", "counts_as_absence", "active", "is_system", "sort_order"
) VALUES
  ('PRESENT',          'Presente',                    'P',   'PRESENT',  '#10b981', false, false, false, true, true, 10),
  ('ABSENT',           'Inasistencia',                'AS',  'ABSENT',   '#ef4444', false, false, true,  true, true, 20),
  ('ABSENT_JUSTIFIED', 'Inasistencia justificada',    'AC',  'ABSENT',   '#f59e0b', true,  false, true,  true, true, 30),
  ('LICENSE',          'Licencia médica',             'LM',  'LICENSE',  '#ec4899', false, true,  false, true, true, 40),
  ('PERMIT',           'Permiso administrativo',      'PA',  'PERMIT',   '#a855f7', true,  false, false, true, true, 50),
  ('VACATION',         'Vacaciones',                  'V',   'VACATION', '#3b82f6', false, false, false, true, true, 60),
  ('LATE',             'Atraso',                      'AT',  'LATE',     '#f97316', false, false, false, true, true, 70),
  ('UNPAID_PERMIT',    'Permiso sin goce de sueldo',  'PSG', 'PERMIT',   '#6366f1', true,  false, false, true, true, 80),
  ('COMMISSION',       'Comisión de servicio',        'CS',  'PRESENT',  '#0ea5e9', true,  false, false, true, true, 90),
  ('TRAINING',         'Capacitación',                'CAP', 'PRESENT',  '#14b8a6', true,  false, false, true, true, 100),
  ('SUSPENSION',       'Suspensión',                  'SUS', 'ABSENT',   '#b91c1c', true,  true,  true,  true, true, 110),
  ('OTHER',            'Otro',                        'OT',  'PERMIT',   '#64748b', true,  false, false, true, true, 120)
ON CONFLICT ("code") DO NOTHING;

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "type_code" varchar(30),
  ADD COLUMN IF NOT EXISTS "section" varchar(80),
  ADD COLUMN IF NOT EXISTS "reason" text,
  ADD COLUMN IF NOT EXISTS "document_ref" text;

UPDATE "attendance_records"
SET "type_code" = CASE
  WHEN "status" = 'ABSENT' AND coalesce(btrim("comment"), '') <> '' THEN 'ABSENT_JUSTIFIED'
  ELSE "status"
END
WHERE "type_code" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_records_type_code_fk'
  ) THEN
    ALTER TABLE "attendance_records"
      ADD CONSTRAINT "attendance_records_type_code_fk"
      FOREIGN KEY ("type_code") REFERENCES "public"."attendance_types"("code")
      ON DELETE restrict ON UPDATE cascade;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "attendance_type_code_idx"
  ON "attendance_records" USING btree ("type_code");

CREATE TABLE IF NOT EXISTS "attendance_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "worker_id" uuid NOT NULL,
  "worker_rut" varchar(20) NOT NULL DEFAULT '',
  "worker_name" varchar(120) NOT NULL DEFAULT '',
  "date_key" date NOT NULL,
  "action" varchar(20) NOT NULL,
  "previous_status" varchar(20),
  "previous_type_code" varchar(30),
  "previous_comment" text,
  "new_status" varchar(20),
  "new_type_code" varchar(30),
  "new_reason" text,
  "new_comment" text,
  "new_document_ref" text,
  "section" varchar(80),
  "changed_by" varchar(80),
  "source" varchar(30) NOT NULL DEFAULT 'MANUAL',
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "attendance_history_worker_date_idx"
  ON "attendance_history" USING btree ("worker_id", "date_key", "changed_at");
CREATE INDEX IF NOT EXISTS "attendance_history_changed_at_idx"
  ON "attendance_history" USING btree ("changed_at");

CREATE TABLE IF NOT EXISTS "import_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "source_type" varchar(30) NOT NULL,
  "source_name" varchar(200) NOT NULL,
  "raw_excerpt" text,
  "imported_by" varchar(80),
  "accepted_count" integer NOT NULL DEFAULT 0,
  "rejected_count" integer NOT NULL DEFAULT 0,
  "modified_count" integer NOT NULL DEFAULT 0,
  "created_workers_count" integer NOT NULL DEFAULT 0,
  "status" varchar(20) NOT NULL DEFAULT 'APPLIED',
  "snapshot_json" text NOT NULL DEFAULT '{}',
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "rolled_back_at" timestamp with time zone,
  "rolled_back_by" varchar(80),
  CONSTRAINT "import_batches_status_check" CHECK ("status" in ('APPLIED', 'ROLLED_BACK'))
);

CREATE INDEX IF NOT EXISTS "import_batches_created_at_idx"
  ON "import_batches" USING btree ("created_at");
