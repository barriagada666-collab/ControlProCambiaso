-- ===========================================================================
-- Attendance Service · attendance_db · Migración 001
-- Asistencia, atrasos y eventos. PostgreSQL 16+. Zona horaria de sesión: UTC.
-- ===========================================================================

CREATE TABLE attendance_statuses (
  code                  TEXT PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE,
  counts_as_attendance  BOOLEAN NOT NULL,
  is_workday            BOOLEAN NOT NULL,
  color                 TEXT NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order            SMALLINT NOT NULL
);

INSERT INTO attendance_statuses (code, name, counts_as_attendance, is_workday, color, sort_order) VALUES
  ('P',   'Presente',            TRUE,  TRUE,  '#16A34A', 1),
  ('AT',  'Atraso',              TRUE,  TRUE,  '#D97706', 2),
  ('AC',  'Ausente con aviso',   FALSE, TRUE,  '#2563EB', 3),
  ('AS',  'Ausente sin aviso',   FALSE, TRUE,  '#DC2626', 4),
  ('PE',  'Permiso',            FALSE, TRUE,  '#7C3AED', 5),
  ('LIC', 'Licencia',           FALSE, TRUE,  '#EA580C', 6),
  ('LB',  'Libre',              FALSE, FALSE, '#6B7280', 7),
  ('FE',  'Feriado',            FALSE, FALSE, '#0D9488', 8),
  ('Vac', 'Vacaciones',         FALSE, FALSE, '#DB2777', 9);

CREATE TABLE attendance_records (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Referencias externas: viven en Workers Service; no hay FK entre bases.
  worker_id             UUID NOT NULL,
  department_id         UUID NOT NULL,
  work_date             DATE NOT NULL,
  status                TEXT NOT NULL REFERENCES attendance_statuses(code) ON DELETE RESTRICT,
  check_in              TIMESTAMPTZ,
  check_out             TIMESTAMPTZ,
  late_minutes          INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  early_leave_minutes   INTEGER NOT NULL DEFAULT 0 CHECK (early_leave_minutes >= 0),
  overtime_minutes      INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  notified_at           TIMESTAMPTZ,
  notice_receiver       TEXT,
  justification         TEXT NOT NULL DEFAULT '',
  support_document_url  TEXT,
  source                TEXT NOT NULL DEFAULT 'MANUAL'
                        CHECK (source IN ('MANUAL', 'IMPORT', 'AI', 'SYSTEM')),
  external_ref          TEXT,
  notes                 TEXT NOT NULL DEFAULT '',
  version               INTEGER NOT NULL DEFAULT 1,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            UUID,
  updated_by            UUID,
  UNIQUE (worker_id, work_date),
  CHECK (check_in IS NULL OR check_out IS NULL OR check_out > check_in),
  CHECK (status <> 'AT' OR late_minutes > 0),
  CHECK (
    status <> 'AC'
    OR (notified_at IS NOT NULL AND length(btrim(COALESCE(notice_receiver, ''))) > 0)
  )
);

CREATE INDEX idx_attendance_work_date ON attendance_records (work_date DESC);
CREATE INDEX idx_attendance_worker_date ON attendance_records (worker_id, work_date DESC);
CREATE INDEX idx_attendance_department_date ON attendance_records (department_id, work_date DESC);
CREATE INDEX idx_attendance_late ON attendance_records (department_id, work_date) WHERE status = 'AT';
CREATE UNIQUE INDEX idx_attendance_external_ref ON attendance_records (external_ref)
  WHERE external_ref IS NOT NULL;

CREATE TABLE attendance_events (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attendance_id UUID NOT NULL REFERENCES attendance_records(id) ON DELETE RESTRICT,
  event_type    TEXT NOT NULL CHECK (event_type IN ('INSERT', 'UPDATE', 'STATUS_CHANGE', 'NOTICE', 'CORRECTION')),
  before_data   JSONB,
  after_data    JSONB NOT NULL,
  reason        TEXT,
  actor_id      UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_attendance_events_record ON attendance_events (attendance_id, created_at DESC);

CREATE TABLE audit_outbox (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service        TEXT NOT NULL DEFAULT 'attendance',
  table_name     TEXT NOT NULL,
  operation      TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  record_id      TEXT,
  before_data    JSONB,
  after_data     JSONB,
  changed_by     UUID,
  correlation_id TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_at  TIMESTAMPTZ
);

CREATE INDEX idx_audit_outbox_pending ON audit_outbox (created_at) WHERE dispatched_at IS NULL;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_audit_row() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  v_record TEXT;
  v_before JSONB;
  v_after  JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_record := OLD.id::text;
    v_before := to_jsonb(OLD);
  ELSIF TG_OP = 'UPDATE' THEN
    v_record := NEW.id::text;
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
  ELSE
    v_record := NEW.id::text;
    v_after := to_jsonb(NEW);
  END IF;
  INSERT INTO audit_outbox (table_name, operation, record_id, before_data, after_data, changed_by, correlation_id)
  VALUES (
    TG_TABLE_NAME, TG_OP, v_record, v_before, v_after,
    NULLIF(current_setting('app.user_id', true), '')::uuid,
    NULLIF(current_setting('app.correlation_id', true), '')
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE OR REPLACE FUNCTION fn_set_updated_at() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fn_attendance_history() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO attendance_events (attendance_id, event_type, before_data, after_data, actor_id)
  VALUES (
    NEW.id,
    CASE
      WHEN TG_OP = 'INSERT' THEN 'INSERT'
      WHEN OLD.status IS DISTINCT FROM NEW.status THEN 'STATUS_CHANGE'
      ELSE 'UPDATE'
    END,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END,
    to_jsonb(NEW),
    NULLIF(current_setting('app.user_id', true), '')::uuid
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fn_attendance_forbid_delete() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Los registros de asistencia son históricos: no se eliminan, se corrigen con UPDATE'
    USING ERRCODE = '23503';
END;
$$;

CREATE TRIGGER trg_attendance_updated_at BEFORE UPDATE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_attendance_history AFTER INSERT OR UPDATE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION fn_attendance_history();
CREATE TRIGGER trg_attendance_forbid_delete BEFORE DELETE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION fn_attendance_forbid_delete();
CREATE TRIGGER trg_attendance_audit AFTER INSERT OR UPDATE OR DELETE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();

-- ---------------------------------------------------------------------------
-- Funciones de negocio
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_attendance_register(
  p_id                 UUID,
  p_worker_id          UUID,
  p_department_id      UUID,
  p_work_date          DATE,
  p_status             TEXT,
  p_check_in           TIMESTAMPTZ,
  p_check_out          TIMESTAMPTZ,
  p_late_minutes       INTEGER,
  p_early_leave_minutes INTEGER,
  p_overtime_minutes   INTEGER,
  p_notified_at        TIMESTAMPTZ,
  p_notice_receiver    TEXT,
  p_justification      TEXT,
  p_document_url       TEXT,
  p_source             TEXT,
  p_external_ref       TEXT,
  p_notes              TEXT,
  p_actor              UUID
) RETURNS attendance_records
LANGUAGE plpgsql AS $$
DECLARE
  v_record attendance_records;
  v_status attendance_statuses;
BEGIN
  SELECT * INTO v_status FROM attendance_statuses WHERE code = p_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Estado de asistencia desconocido: %', p_status USING ERRCODE = '23514';
  END IF;
  IF p_work_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'No se registra asistencia en fechas futuras' USING ERRCODE = '23514';
  END IF;
  IF p_status = 'AT' AND COALESCE(p_late_minutes, 0) <= 0 THEN
    RAISE EXCEPTION 'El estado AT exige minutos de atraso mayores que cero' USING ERRCODE = '23514';
  END IF;
  IF p_status = 'AC' AND (p_notified_at IS NULL OR length(btrim(COALESCE(p_notice_receiver, ''))) = 0) THEN
    RAISE EXCEPTION 'El estado AC exige fecha/hora de aviso y receptor' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM attendance_records WHERE worker_id = p_worker_id AND work_date = p_work_date) THEN
    RAISE EXCEPTION 'Ya existe asistencia para el trabajador en esa fecha' USING ERRCODE = '23505';
  END IF;

  INSERT INTO attendance_records (
    id, worker_id, department_id, work_date, status, check_in, check_out,
    late_minutes, early_leave_minutes, overtime_minutes, notified_at, notice_receiver,
    justification, support_document_url, source, external_ref, notes, created_by, updated_by
  ) VALUES (
    p_id, p_worker_id, p_department_id, p_work_date, p_status, p_check_in, p_check_out,
    COALESCE(p_late_minutes, 0), COALESCE(p_early_leave_minutes, 0), COALESCE(p_overtime_minutes, 0),
    p_notified_at, p_notice_receiver, COALESCE(p_justification, ''), p_document_url,
    COALESCE(p_source, 'MANUAL'), p_external_ref, COALESCE(p_notes, ''), p_actor, p_actor
  )
  RETURNING * INTO v_record;
  RETURN v_record;
END;
$$;

CREATE OR REPLACE FUNCTION sp_attendance_update(
  p_id                  UUID,
  p_status              TEXT,
  p_check_in            TIMESTAMPTZ,
  p_check_out           TIMESTAMPTZ,
  p_late_minutes        INTEGER,
  p_early_leave_minutes INTEGER,
  p_overtime_minutes    INTEGER,
  p_notified_at         TIMESTAMPTZ,
  p_notice_receiver     TEXT,
  p_justification       TEXT,
  p_document_url        TEXT,
  p_notes               TEXT,
  p_actor               UUID
) RETURNS attendance_records
LANGUAGE plpgsql AS $$
DECLARE
  v_record attendance_records;
BEGIN
  SELECT * INTO v_record FROM attendance_records WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registro de asistencia % no encontrado', p_id USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM attendance_statuses WHERE code = p_status) THEN
    RAISE EXCEPTION 'Estado de asistencia desconocido: %', p_status USING ERRCODE = '23514';
  END IF;
  IF p_status = 'AT' AND COALESCE(p_late_minutes, 0) <= 0 THEN
    RAISE EXCEPTION 'El estado AT exige minutos de atraso mayores que cero' USING ERRCODE = '23514';
  END IF;
  IF p_status = 'AC' AND (p_notified_at IS NULL OR length(btrim(COALESCE(p_notice_receiver, ''))) = 0) THEN
    RAISE EXCEPTION 'El estado AC exige fecha/hora de aviso y receptor' USING ERRCODE = '23514';
  END IF;

  UPDATE attendance_records
     SET status = p_status,
         check_in = p_check_in,
         check_out = p_check_out,
         late_minutes = COALESCE(p_late_minutes, 0),
         early_leave_minutes = COALESCE(p_early_leave_minutes, 0),
         overtime_minutes = COALESCE(p_overtime_minutes, 0),
         notified_at = p_notified_at,
         notice_receiver = p_notice_receiver,
         justification = COALESCE(p_justification, ''),
         support_document_url = p_document_url,
         notes = COALESCE(p_notes, ''),
         version = version + 1,
         updated_by = p_actor
   WHERE id = p_id
  RETURNING * INTO v_record;
  RETURN v_record;
END;
$$;

CREATE OR REPLACE FUNCTION sp_attendance_summary(
  p_from          DATE,
  p_to            DATE,
  p_department_ids UUID[] DEFAULT NULL,
  p_worker_id     UUID DEFAULT NULL
)
RETURNS TABLE (
  worker_id       UUID,
  department_id   UUID,
  programmed_days BIGINT,
  attended_days   BIGINT,
  absent_days     BIGINT,
  late_days       BIGINT,
  late_minutes    BIGINT,
  justified_days  BIGINT,
  attendance_rate NUMERIC
)
LANGUAGE sql STABLE AS $$
  SELECT r.worker_id,
         r.department_id,
         count(*) FILTER (WHERE s.is_workday) AS programmed_days,
         count(*) FILTER (WHERE s.counts_as_attendance) AS attended_days,
         count(*) FILTER (WHERE s.is_workday AND NOT s.counts_as_attendance) AS absent_days,
         count(*) FILTER (WHERE r.status = 'AT') AS late_days,
         COALESCE(sum(r.late_minutes) FILTER (WHERE r.status = 'AT'), 0) AS late_minutes,
         count(*) FILTER (WHERE r.status IN ('PE', 'LIC', 'AC')) AS justified_days,
         CASE
           WHEN count(*) FILTER (WHERE s.is_workday) = 0 THEN NULL
           ELSE round(
             100.0 * count(*) FILTER (WHERE s.counts_as_attendance)
             / count(*) FILTER (WHERE s.is_workday), 2)
         END AS attendance_rate
    FROM attendance_records r
    JOIN attendance_statuses s ON s.code = r.status
   WHERE r.work_date BETWEEN p_from AND p_to
     AND (p_department_ids IS NULL OR r.department_id = ANY(p_department_ids))
     AND (p_worker_id IS NULL OR r.worker_id = p_worker_id)
   GROUP BY r.worker_id, r.department_id
   ORDER BY r.worker_id;
$$;

-- ---------------------------------------------------------------------------
-- Vistas
-- ---------------------------------------------------------------------------
CREATE VIEW v_attendance_full AS
SELECT r.id, r.worker_id, r.department_id, r.work_date, r.status,
       s.name AS status_name, s.counts_as_attendance, s.is_workday, s.color,
       r.check_in, r.check_out, r.late_minutes, r.early_leave_minutes, r.overtime_minutes,
       r.notified_at, r.notice_receiver, r.justification, r.support_document_url,
       r.source, r.external_ref, r.notes, r.version, r.created_at, r.updated_at
  FROM attendance_records r
  JOIN attendance_statuses s ON s.code = r.status;

CREATE VIEW v_attendance_monthly AS
SELECT worker_id,
       department_id,
       date_trunc('month', work_date)::date AS month,
       count(*) FILTER (WHERE is_workday) AS programmed_days,
       count(*) FILTER (WHERE counts_as_attendance) AS attended_days,
       count(*) FILTER (WHERE status = 'AT') AS late_days,
       sum(late_minutes) FILTER (WHERE status = 'AT') AS late_minutes
  FROM v_attendance_full
 GROUP BY worker_id, department_id, date_trunc('month', work_date);
