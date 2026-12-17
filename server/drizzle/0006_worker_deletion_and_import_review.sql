-- Eliminación lógica de trabajadores (distinta de desactivación) y respaldo de operaciones destructivas.
ALTER TABLE "workers" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "workers_deleted_at_idx" ON "workers" ("deleted_at");

CREATE TABLE IF NOT EXISTS "worker_deletion_backups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "batch_id" varchar(40) NOT NULL,
  "worker_id" uuid NOT NULL,
  "worker_rut" varchar(20) NOT NULL,
  "worker_name" varchar(120) NOT NULL,
  "section_name" varchar(80),
  "mode" varchar(16) NOT NULL,
  "payload_json" text NOT NULL,
  "reason" text,
  "requested_by" varchar(80),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "restored_at" timestamp with time zone,
  "restored_by" varchar(80),
  CONSTRAINT "worker_deletion_backups_mode_check" CHECK ("mode" in ('LOGICAL', 'PHYSICAL'))
);
CREATE INDEX IF NOT EXISTS "worker_deletion_backups_batch_idx" ON "worker_deletion_backups" ("batch_id");
CREATE INDEX IF NOT EXISTS "worker_deletion_backups_worker_idx" ON "worker_deletion_backups" ("worker_id");
CREATE INDEX IF NOT EXISTS "worker_deletion_backups_created_idx" ON "worker_deletion_backups" ("created_at");
