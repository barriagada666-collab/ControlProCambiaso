-- Migración 0001: integridad referencial de secciones, unicidad case-insensitive, validación de fechas e índices compuestos.
-- Reversible manualmente eliminando los índices y constraints añadidos.

-- 1. Normalizar espacios en secciones existentes y alinear trabajadores con la sección canónica.
UPDATE "sections" SET "name" = btrim("name") WHERE "name" <> btrim("name");

UPDATE "workers" w
SET "section" = s."name"
FROM "sections" s
WHERE lower(btrim(w."section")) = lower(s."name")
  AND w."section" <> s."name";

-- 2. Insertar secciones faltantes referenciadas por trabajadores existentes.
INSERT INTO "sections" ("name")
SELECT DISTINCT btrim(w."section")
FROM "workers" w
WHERE btrim(w."section") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "sections" s WHERE lower(s."name") = lower(btrim(w."section"))
  )
ON CONFLICT DO NOTHING;

-- 3. Eliminar posibles duplicados que solo difieran en mayúsculas/minúsculas conservando el más antiguo.
DELETE FROM "sections" a
USING "sections" b
WHERE lower(a."name") = lower(b."name")
  AND (a."created_at" > b."created_at" OR (a."created_at" = b."created_at" AND a."id" > b."id"));

-- 4. Unicidad case-insensitive de secciones e integridad referencial desde workers.
CREATE UNIQUE INDEX IF NOT EXISTS "sections_name_lower_uq" ON "sections" USING btree (lower("name"));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workers_section_sections_name_fk'
  ) THEN
    ALTER TABLE "workers"
      ADD CONSTRAINT "workers_section_sections_name_fk"
      FOREIGN KEY ("section") REFERENCES "public"."sections"("name")
      ON DELETE restrict ON UPDATE cascade;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'workers_hire_date_check'
  ) THEN
    ALTER TABLE "workers"
      ADD CONSTRAINT "workers_hire_date_check"
      CHECK ("workers"."hire_date" >= DATE '1900-01-01');
  END IF;
END $$;

-- 5. Índices compuestos para paginación filtrada y resumen diario.
CREATE INDEX IF NOT EXISTS "workers_active_name_idx" ON "workers" USING btree ("active", "name");
CREATE INDEX IF NOT EXISTS "workers_active_section_idx" ON "workers" USING btree ("active", "section");
CREATE INDEX IF NOT EXISTS "attendance_date_status_idx" ON "attendance_records" USING btree ("date_key", "status");
