-- Índices adicionales de rendimiento e integridad tras auditoría integral
CREATE INDEX IF NOT EXISTS "schedule_exceptions_worker_id_idx"
  ON "schedule_exceptions" ("worker_id");

CREATE INDEX IF NOT EXISTS "attendance_history_date_changed_idx"
  ON "attendance_history" ("date_key", "changed_at");

CREATE INDEX IF NOT EXISTS "attendance_records_section_lower_idx"
  ON "attendance_records" (lower("section"));

CREATE INDEX IF NOT EXISTS "attendance_history_section_lower_idx"
  ON "attendance_history" (lower("section"));

CREATE INDEX IF NOT EXISTS "workers_section_lower_idx"
  ON "workers" (lower("section"));

CREATE INDEX IF NOT EXISTS "workers_department_lower_idx"
  ON "workers" (lower("department"));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_records_schedule_code_chk') THEN
    ALTER TABLE "attendance_records"
      ADD CONSTRAINT "attendance_records_schedule_code_chk"
      CHECK ("schedule_code" IS NULL OR "schedule_code" in ('MANANA', 'TARDE', 'NOCHE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_records_exit_mode_chk') THEN
    ALTER TABLE "attendance_records"
      ADD CONSTRAINT "attendance_records_exit_mode_chk"
      CHECK ("exit_mode" IS NULL OR "exit_mode" in ('EARLY_EXIT', 'TEMPORARY_EXIT'));
  END IF;
END $$;
