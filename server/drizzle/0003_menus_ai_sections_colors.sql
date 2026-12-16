-- Migración 0003: colores únicos por sección, usuarios/roles/parámetros configurables
-- e integración cifrada de Inteligencia Artificial SubQ Savant 1.4.

ALTER TABLE "sections"
  ADD COLUMN IF NOT EXISTS "color" varchar(20) NOT NULL DEFAULT '#0284c7';

UPDATE "sections" SET "color" = CASE lower("name")
  WHEN 'extrusión' THEN '#0284c7'
  WHEN 'extrusion' THEN '#0284c7'
  WHEN 'sellado' THEN '#7c3aed'
  WHEN 'alusa' THEN '#0891b2'
  WHEN 'recuperado' THEN '#0d9488'
  WHEN 'mantenimiento' THEN '#475569'
  WHEN 'bodega' THEN '#4338ca'
  ELSE "color"
END;

CREATE TABLE IF NOT EXISTS "app_users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "username" varchar(80) NOT NULL,
  "name" varchar(120) NOT NULL,
  "role" varchar(20) NOT NULL,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "app_users_role_check" CHECK ("role" in ('ADMIN', 'SUPERVISOR', 'VIEWER'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "app_users_username_lower_uq"
  ON "app_users" USING btree (lower("username"));

INSERT INTO "app_users" ("username", "name", "role", "active") VALUES
  ('admin',      'Administrador', 'ADMIN',      true),
  ('supervisor', 'Supervisor',    'SUPERVISOR', true),
  ('viewer',     'Visualizador',  'VIEWER',     true)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS "app_parameters" (
  "key" varchar(60) PRIMARY KEY NOT NULL,
  "value" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" varchar(80)
);

INSERT INTO "app_parameters" ("key", "value", "updated_by") VALUES
  ('system', '{"minAttendanceThreshold":0.85,"maxConsecutiveAbsences":3,"workingDays":[1,2,3,4,5],"defaultShift":"Mañana"}', 'system'),
  ('reasons', '["Enfermedad / Reposo médico","Trámite personal","Permiso sindical","Emergencia familiar","Derivado a IST","Locomoción / Atraso","Capacitación interna","Comisión de servicio","Sin aviso previo"]', 'system'),
  ('rolePermissions', '{"ADMIN":["inicio","calendario","trabajadores","importacion","informes","mantenedores","administracion"],"SUPERVISOR":["inicio","calendario","trabajadores","importacion","informes","mantenedores"],"VIEWER":["inicio","calendario","trabajadores","informes"]}', 'system')
ON CONFLICT ("key") DO NOTHING;

CREATE TABLE IF NOT EXISTS "ai_integrations" (
  "provider" varchar(40) PRIMARY KEY NOT NULL,
  "model" varchar(80) NOT NULL DEFAULT 'subq-savant-1.4',
  "endpoint_url" varchar(255) NOT NULL DEFAULT 'https://api.subq.ai/v1',
  "encrypted_api_key" text,
  "key_hint" varchar(32),
  "enabled" boolean NOT NULL DEFAULT true,
  "last_status" varchar(40) NOT NULL DEFAULT 'UNCONFIGURED',
  "last_latency_ms" integer,
  "last_tested_at" timestamp with time zone,
  "last_error" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" varchar(80)
);

INSERT INTO "ai_integrations" ("provider", "model", "endpoint_url", "enabled", "last_status", "updated_by")
VALUES ('subq', 'subq-savant-1.4', 'https://api.subq.ai/v1', true, 'UNCONFIGURED', 'system')
ON CONFLICT ("provider") DO NOTHING;
