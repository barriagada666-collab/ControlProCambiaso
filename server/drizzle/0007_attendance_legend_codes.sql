-- Migración 0007: códigos propios de la leyenda de asistencia A, C/P y C/T.
-- No son alias: A es ausencia genérica, C/P es permiso y C/T es cambio de turno.
-- No se convierten automáticamente en AS/AC, PE ni P respectivamente.

INSERT INTO "attendance_types" (
  "code", "name", "short_code", "base_status", "category", "statistical_treatment", "color",
  "requires_reason", "requires_document", "counts_as_absence", "is_historical", "allows_period",
  "requires_authorization", "requires_schedule", "metadata_config", "active", "is_system", "sort_order"
) VALUES
  ('A',   'Ausente (sin clasificar)', 'A',   'ABSENT',  'Inasistencia',              'AUSENCIA_GENERICA',  '#e11d48', true,  false, true,  false, false, false, false, '{"pendingClassification":true}', true, true, 15),
  ('C/P', 'Con permiso',              'C/P', 'PERMIT',  'Permiso',                   'PERMISO_CON_PERMISO','#d946ef', true,  false, false, false, false, true,  false, '{}',                             true, true, 75),
  ('C/T', 'Cambio de turno',          'C/T', 'PRESENT', 'Asistencia con incidencia', 'CAMBIO_TURNO',       '#0ea5e9', true,  false, false, false, false, true,  true,  '{}',                             true, true, 95)
ON CONFLICT ("code") DO NOTHING;
