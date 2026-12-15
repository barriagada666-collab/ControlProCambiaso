-- reports_db · Microservicio de estadísticas, informes y exportaciones
-- Base independiente: trabajadores, asistencias y ausencias se consultan por API.
SET timezone = 'UTC';

-- ---------------------------------------------------------------------------
-- Catálogo de informes
-- ---------------------------------------------------------------------------
CREATE TABLE report_templates (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL,
  module      TEXT NOT NULL
                CHECK (module IN ('attendance', 'absences', 'workers', 'audit', 'dashboard')),
  default_format TEXT NOT NULL DEFAULT 'JSON' CHECK (default_format IN ('JSON', 'CSV')),
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT report_template_code_format CHECK (code ~ '^[A-Z][A-Z0-9_]{2,39}$')
);

-- ---------------------------------------------------------------------------
-- Ejecuciones de informes (historial persistente)
-- ---------------------------------------------------------------------------
CREATE TABLE report_runs (
  id                  UUID PRIMARY KEY,
  template_code       TEXT NOT NULL REFERENCES report_templates(code),
  report_type         TEXT NOT NULL,
  params              JSONB NOT NULL DEFAULT '{}'::jsonb,
  department_ids      UUID[] NOT NULL DEFAULT '{}',
  requested_by        UUID,
  requested_by_username TEXT NOT NULL,
  requested_by_role   TEXT NOT NULL
                        CHECK (requested_by_role IN ('ADMIN', 'SUPERVISOR', 'VIEWER', 'SERVICE')),
  status              TEXT NOT NULL DEFAULT 'RUNNING'
                        CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  row_count           INTEGER CHECK (row_count IS NULL OR row_count >= 0),
  result              JSONB,
  error_message       TEXT,
  correlation_id      TEXT,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT report_run_finished_consistency CHECK (
    (status = 'RUNNING' AND completed_at IS NULL AND result IS NULL AND error_message IS NULL)
    OR (status = 'COMPLETED' AND completed_at IS NOT NULL AND result IS NOT NULL)
    OR (status = 'FAILED' AND completed_at IS NOT NULL AND error_message IS NOT NULL)
  ),
  CONSTRAINT report_run_rows_only_finished CHECK (status <> 'RUNNING' OR row_count IS NULL)
);

CREATE INDEX report_runs_status_idx ON report_runs (status, created_at DESC);
CREATE INDEX report_runs_template_idx ON report_runs (template_code, created_at DESC);
CREATE INDEX report_runs_requested_by_idx ON report_runs (requested_by, created_at DESC);
CREATE INDEX report_runs_created_at_idx ON report_runs (created_at DESC);
CREATE INDEX report_runs_failed_idx ON report_runs (created_at DESC) WHERE status = 'FAILED';

-- ---------------------------------------------------------------------------
-- Auditoría
-- ---------------------------------------------------------------------------
CREATE TABLE audit_outbox (
  id            BIGSERIAL PRIMARY KEY,
  table_name    TEXT NOT NULL,
  operation     TEXT NOT NULL,
  record_id     TEXT NOT NULL,
  before_data   JSONB,
  after_data    JSONB,
  actor_id      UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_at TIMESTAMPTZ
);

CREATE INDEX audit_outbox_pending_idx ON audit_outbox (created_at) WHERE dispatched_at IS NULL;

-- ---------------------------------------------------------------------------
-- Catálogo inicial
-- ---------------------------------------------------------------------------
INSERT INTO report_templates (code, name, description, module, default_format) VALUES
  ('ATTENDANCE_PERIOD', 'Asistencia por período', 'Detalle y resumen de asistencia de un rango de fechas', 'attendance', 'CSV'),
  ('ABSENCES_PERIOD', 'Ausencias por período', 'Permisos, licencias y vacaciones de un rango de fechas', 'absences', 'CSV'),
  ('WORKER_ROSTER', 'Nómina de trabajadores', 'Trabajadores activos con su organización', 'workers', 'CSV'),
  ('DASHBOARD_PERIOD', 'Tablero consolidado', 'Indicadores agregados de asistencia y ausencias', 'dashboard', 'JSON');

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_reports_touch() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_report_templates_touch BEFORE UPDATE ON report_templates
  FOR EACH ROW EXECUTE FUNCTION fn_reports_touch();
CREATE TRIGGER trg_report_runs_touch BEFORE UPDATE ON report_runs
  FOR EACH ROW EXECUTE FUNCTION fn_reports_touch();

-- Los informes terminados son históricos: no se reabren, reescriben ni eliminan.
CREATE OR REPLACE FUNCTION fn_report_runs_protect() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'RUNNING' THEN
      RAISE EXCEPTION 'No se puede eliminar una ejecución de informe terminada'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'RUNNING' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.result IS DISTINCT FROM OLD.result
       OR NEW.row_count IS DISTINCT FROM OLD.row_count
       OR NEW.error_message IS DISTINCT FROM OLD.error_message
       OR NEW.template_code IS DISTINCT FROM OLD.template_code
       OR NEW.params IS DISTINCT FROM OLD.params THEN
      RAISE EXCEPTION 'La ejecución de informe ya está cerrada y no puede modificarse'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_report_runs_protect BEFORE UPDATE OR DELETE ON report_runs
  FOR EACH ROW EXECUTE FUNCTION fn_report_runs_protect();

CREATE OR REPLACE FUNCTION fn_reports_audit() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO audit_outbox (table_name, operation, record_id, before_data, after_data, actor_id)
  VALUES (
    TG_TABLE_NAME,
    TG_OP,
    COALESCE(to_jsonb(NEW) ->> 'id', to_jsonb(OLD) ->> 'id', to_jsonb(NEW) ->> 'code', to_jsonb(OLD) ->> 'code'),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    NULL
  );
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_report_templates_audit AFTER INSERT OR UPDATE OR DELETE ON report_templates
  FOR EACH ROW EXECUTE FUNCTION fn_reports_audit();
CREATE TRIGGER trg_report_runs_audit AFTER INSERT OR UPDATE OR DELETE ON report_runs
  FOR EACH ROW EXECUTE FUNCTION fn_reports_audit();

-- ---------------------------------------------------------------------------
-- Funciones almacenadas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_report_create_run(
  p_id UUID,
  p_template TEXT,
  p_params JSONB,
  p_department_ids UUID[],
  p_requested_by UUID,
  p_username TEXT,
  p_role TEXT,
  p_correlation TEXT
) RETURNS report_runs AS $$
DECLARE
  v_template report_templates%ROWTYPE;
  v_row report_runs%ROWTYPE;
BEGIN
  SELECT * INTO v_template FROM report_templates WHERE code = upper(btrim(p_template));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plantilla de informe desconocida: %', p_template USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_template.active THEN
    RAISE EXCEPTION 'La plantilla % está inactiva', p_template USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO report_runs (
    id, template_code, report_type, params, department_ids,
    requested_by, requested_by_username, requested_by_role, correlation_id
  ) VALUES (
    p_id, v_template.code, v_template.code, COALESCE(p_params, '{}'::jsonb),
    COALESCE(p_department_ids, '{}'), p_requested_by, btrim(p_username), p_role, p_correlation
  )
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_report_complete_run(
  p_id UUID,
  p_row_count INTEGER,
  p_result JSONB
) RETURNS report_runs AS $$
DECLARE
  v_row report_runs%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM report_runs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ejecución de informe no encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'La ejecución ya fue cerrada con estado %', v_row.status USING ERRCODE = 'P0001';
  END IF;
  IF p_row_count IS NULL OR p_row_count < 0 THEN
    RAISE EXCEPTION 'El número de filas debe ser no negativo' USING ERRCODE = 'P0001';
  END IF;

  UPDATE report_runs
     SET status = 'COMPLETED',
         row_count = p_row_count,
         result = COALESCE(p_result, '{}'::jsonb),
         completed_at = now()
   WHERE id = p_id
   RETURNING * INTO v_row;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_report_fail_run(
  p_id UUID,
  p_error TEXT
) RETURNS report_runs AS $$
DECLARE
  v_row report_runs%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM report_runs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ejecución de informe no encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'La ejecución ya fue cerrada con estado %', v_row.status USING ERRCODE = 'P0001';
  END IF;

  UPDATE report_runs
     SET status = 'FAILED',
         error_message = left(COALESCE(NULLIF(btrim(p_error), ''), 'Error desconocido'), 500),
         completed_at = now()
   WHERE id = p_id
   RETURNING * INTO v_row;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_report_summary(
  p_from DATE,
  p_to DATE
) RETURNS TABLE (
  total_runs BIGINT,
  completed_runs BIGINT,
  failed_runs BIGINT,
  running_runs BIGINT,
  total_rows BIGINT,
  average_rows NUMERIC,
  last_run_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
    SELECT count(*)::BIGINT,
           count(*) FILTER (WHERE status = 'COMPLETED')::BIGINT,
           count(*) FILTER (WHERE status = 'FAILED')::BIGINT,
           count(*) FILTER (WHERE status = 'RUNNING')::BIGINT,
           COALESCE(sum(row_count), 0)::BIGINT,
           round(avg(row_count) FILTER (WHERE status = 'COMPLETED'), 2),
           max(created_at)
      FROM report_runs
     WHERE created_at >= p_from::timestamptz
       AND created_at < (p_to + 1)::timestamptz;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION sp_audit_mark_dispatched(p_ids BIGINT[]) RETURNS INTEGER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE audit_outbox SET dispatched_at = now()
   WHERE id = ANY(p_ids) AND dispatched_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Vistas
-- ---------------------------------------------------------------------------
CREATE VIEW v_report_runs_full AS
SELECT r.id, r.template_code, t.name AS template_name, t.module, r.report_type,
       r.params, r.department_ids, r.requested_by, r.requested_by_username,
       r.requested_by_role, r.status, r.row_count, r.result, r.error_message,
       r.correlation_id, r.started_at, r.completed_at, r.created_at,
       CASE
         WHEN r.completed_at IS NULL THEN NULL
         ELSE round(extract(epoch FROM (r.completed_at - r.started_at))::numeric, 2)
       END AS duration_seconds
  FROM report_runs r
  JOIN report_templates t ON t.code = r.template_code;

CREATE VIEW v_report_template_usage AS
SELECT t.code, t.name, t.module, t.active,
       count(r.id)::BIGINT AS run_count,
       count(r.id) FILTER (WHERE r.status = 'COMPLETED')::BIGINT AS completed_count,
       count(r.id) FILTER (WHERE r.status = 'FAILED')::BIGINT AS failed_count,
       max(r.created_at) AS last_run_at
  FROM report_templates t
  LEFT JOIN report_runs r ON r.template_code = t.code
 GROUP BY t.code, t.name, t.module, t.active;

CREATE VIEW v_report_recent_failures AS
SELECT id, template_code, requested_by_username, error_message, created_at, completed_at
  FROM report_runs
 WHERE status = 'FAILED'
 ORDER BY created_at DESC;
