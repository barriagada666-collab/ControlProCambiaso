-- absences_db · Microservicio de inasistencias, permisos, licencias y vacaciones
-- Base independiente: solo referencias externas por UUID (worker_id, department_id, usuarios).
SET timezone = 'UTC';

-- ---------------------------------------------------------------------------
-- Catálogos
-- ---------------------------------------------------------------------------
CREATE TABLE absence_types (
  code                 TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  category             TEXT NOT NULL CHECK (category IN ('PERMISO', 'LICENCIA', 'VACACIONES', 'AUSENCIA')),
  requires_document    BOOLEAN NOT NULL DEFAULT FALSE,
  is_paid              BOOLEAN NOT NULL DEFAULT TRUE,
  counts_as_workday    BOOLEAN NOT NULL DEFAULT TRUE,
  sensitive_documents  BOOLEAN NOT NULL DEFAULT FALSE,
  color                TEXT NOT NULL,
  sort_order           INTEGER NOT NULL UNIQUE
);

INSERT INTO absence_types
  (code, name, category, requires_document, is_paid, counts_as_workday, sensitive_documents, color, sort_order)
VALUES
  ('PE',  'Permiso',            'PERMISO',   FALSE, TRUE,  TRUE,  FALSE, '#2563EB', 1),
  ('LIC', 'Licencia',           'LICENCIA',  TRUE,  TRUE,  TRUE,  TRUE,  '#DC2626', 2),
  ('Vac', 'Vacaciones',         'VACACIONES', FALSE, TRUE,  FALSE, FALSE, '#0D9488', 3),
  ('AC',  'Ausente con aviso',  'AUSENCIA',  FALSE, FALSE, TRUE,  FALSE, '#D97706', 4),
  ('AS',  'Ausente sin aviso',  'AUSENCIA',  FALSE, FALSE, TRUE,  FALSE, '#7C2D12', 5);

-- ---------------------------------------------------------------------------
-- Solicitudes de ausencia
-- ---------------------------------------------------------------------------
CREATE TABLE absence_requests (
  id                 UUID PRIMARY KEY,
  worker_id          UUID NOT NULL,
  department_id      UUID NOT NULL,
  type_code          TEXT NOT NULL REFERENCES absence_types(code),
  start_date         DATE NOT NULL,
  end_date           DATE NOT NULL,
  days_count         INTEGER NOT NULL CHECK (days_count > 0),
  reason             TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
  status             TEXT NOT NULL DEFAULT 'PENDING'
                       CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_by       UUID,
  requested_by_name  TEXT NOT NULL DEFAULT 'sistema',
  reviewed_by        UUID,
  reviewed_by_name   TEXT,
  reviewed_at        TIMESTAMPTZ,
  review_comment     TEXT,
  document_ref       TEXT,
  external_ref       TEXT,
  version            INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT absence_dates_valid CHECK (end_date >= start_date),
  CONSTRAINT absence_days_match CHECK (days_count = (end_date - start_date) + 1),
  CONSTRAINT absence_reviewed_when_closed CHECK (
    status IN ('PENDING', 'CANCELLED')
    OR (reviewed_at IS NOT NULL AND reviewed_by_name IS NOT NULL)
  )
);

CREATE INDEX absence_worker_dates_idx ON absence_requests (worker_id, start_date, end_date);
CREATE INDEX absence_department_status_idx ON absence_requests (department_id, status);
CREATE INDEX absence_pending_idx ON absence_requests (start_date) WHERE status = 'PENDING';
CREATE UNIQUE INDEX absence_external_ref_uidx
  ON absence_requests (external_ref) WHERE external_ref IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Documentos adjuntos (metadatos; el contenido se guarda fuera de la base)
-- ---------------------------------------------------------------------------
CREATE TABLE absence_documents (
  id            UUID PRIMARY KEY,
  absence_id    UUID NOT NULL REFERENCES absence_requests(id),
  filename      TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  storage_path  TEXT NOT NULL,
  sha256        TEXT,
  sensitive     BOOLEAN NOT NULL DEFAULT FALSE,
  uploaded_by   UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX absence_documents_absence_idx ON absence_documents (absence_id);

-- ---------------------------------------------------------------------------
-- Historial y outbox de auditoría
-- ---------------------------------------------------------------------------
CREATE TABLE absence_events (
  id          BIGSERIAL PRIMARY KEY,
  absence_id  UUID NOT NULL REFERENCES absence_requests(id),
  event_type  TEXT NOT NULL,
  before_data JSONB,
  after_data  JSONB,
  reason      TEXT,
  actor_id    UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX absence_events_absence_idx ON absence_events (absence_id, created_at DESC);

CREATE TABLE audit_outbox (
  id             BIGSERIAL PRIMARY KEY,
  table_name     TEXT NOT NULL,
  operation      TEXT NOT NULL,
  record_id      TEXT NOT NULL,
  before_data    JSONB,
  after_data     JSONB,
  actor_id       UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_at  TIMESTAMPTZ
);

CREATE INDEX audit_outbox_pending_idx ON audit_outbox (created_at) WHERE dispatched_at IS NULL;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_absence_touch() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_absence_touch
  BEFORE UPDATE ON absence_requests
  FOR EACH ROW EXECUTE FUNCTION fn_absence_touch();

CREATE OR REPLACE FUNCTION fn_absence_history() RETURNS TRIGGER AS $$
DECLARE
  v_event TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_event := 'CREATED';
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    v_event := 'STATUS_CHANGE';
  ELSE
    v_event := 'UPDATED';
  END IF;

  INSERT INTO absence_events (absence_id, event_type, before_data, after_data, actor_id)
  VALUES (
    NEW.id,
    v_event,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    to_jsonb(NEW),
    CASE
      WHEN TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN NEW.reviewed_by
      ELSE NEW.requested_by
    END
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_absence_history
  AFTER INSERT OR UPDATE ON absence_requests
  FOR EACH ROW EXECUTE FUNCTION fn_absence_history();

CREATE OR REPLACE FUNCTION fn_absence_protect_history() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Las ausencias son históricas: use anulación (CANCELLED) en vez de eliminar'
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_absence_no_delete
  BEFORE DELETE ON absence_requests
  FOR EACH ROW EXECUTE FUNCTION fn_absence_protect_history();

CREATE TRIGGER trg_absence_document_no_delete
  BEFORE DELETE ON absence_documents
  FOR EACH ROW EXECUTE FUNCTION fn_absence_protect_history();

CREATE OR REPLACE FUNCTION fn_absence_document_defaults() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.sensitive IS NOT TRUE THEN
    SELECT t.sensitive_documents INTO NEW.sensitive
      FROM absence_requests a
      JOIN absence_types t ON t.code = a.type_code
     WHERE a.id = NEW.absence_id;
  END IF;
  NEW.sensitive := COALESCE(NEW.sensitive, FALSE);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_absence_document_defaults
  BEFORE INSERT ON absence_documents
  FOR EACH ROW EXECUTE FUNCTION fn_absence_document_defaults();

CREATE OR REPLACE FUNCTION fn_absence_audit() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO audit_outbox (table_name, operation, record_id, before_data, after_data, actor_id)
  VALUES (
    TG_TABLE_NAME,
    TG_OP,
    COALESCE(NEW.id, OLD.id)::text,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    CASE
      WHEN TG_OP = 'DELETE' THEN NULL
      WHEN TG_OP = 'UPDATE'
        AND (to_jsonb(NEW) ->> 'status') IS DISTINCT FROM (to_jsonb(OLD) ->> 'status')
        THEN (to_jsonb(NEW) ->> 'reviewed_by')::uuid
      WHEN TG_TABLE_NAME = 'absence_documents' THEN (to_jsonb(NEW) ->> 'uploaded_by')::uuid
      ELSE (to_jsonb(NEW) ->> 'requested_by')::uuid
    END
  );
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_absence_audit
  AFTER INSERT OR UPDATE ON absence_requests
  FOR EACH ROW EXECUTE FUNCTION fn_absence_audit();

CREATE TRIGGER trg_absence_document_audit
  AFTER INSERT ON absence_documents
  FOR EACH ROW EXECUTE FUNCTION fn_absence_audit();

-- ---------------------------------------------------------------------------
-- Funciones almacenadas (operaciones transaccionales del dominio)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_absence_create(
  p_id UUID,
  p_worker_id UUID,
  p_department_id UUID,
  p_type_code TEXT,
  p_start_date DATE,
  p_end_date DATE,
  p_reason TEXT,
  p_requested_by UUID,
  p_requested_by_name TEXT,
  p_document_ref TEXT,
  p_external_ref TEXT
) RETURNS absence_requests AS $$
DECLARE
  v_type absence_types%ROWTYPE;
  v_row  absence_requests%ROWTYPE;
BEGIN
  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'La fecha de término no puede ser anterior a la de inicio'
      USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_type FROM absence_types WHERE code = p_type_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tipo de ausencia desconocido: %', p_type_code USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM absence_requests a
     WHERE a.worker_id = p_worker_id
       AND a.status IN ('PENDING', 'APPROVED')
       AND daterange(a.start_date, a.end_date, '[]')
           && daterange(p_start_date, p_end_date, '[]')
  ) THEN
    RAISE EXCEPTION 'El trabajador ya tiene una ausencia vigente o pendiente en ese período'
      USING ERRCODE = '23505';
  END IF;

  IF p_external_ref IS NOT NULL AND EXISTS (
    SELECT 1 FROM absence_requests a WHERE a.external_ref = p_external_ref
  ) THEN
    RAISE EXCEPTION 'La referencia externa ya fue importada' USING ERRCODE = '23505';
  END IF;

  INSERT INTO absence_requests (
    id, worker_id, department_id, type_code, start_date, end_date, days_count,
    reason, requested_by, requested_by_name, document_ref, external_ref
  ) VALUES (
    p_id, p_worker_id, p_department_id, p_type_code, p_start_date, p_end_date,
    (p_end_date - p_start_date) + 1, btrim(p_reason), p_requested_by,
    COALESCE(NULLIF(btrim(p_requested_by_name), ''), 'sistema'), p_document_ref, p_external_ref
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_absence_review(
  p_id UUID,
  p_decision TEXT,
  p_comment TEXT,
  p_reviewer_id UUID,
  p_reviewer_name TEXT
) RETURNS absence_requests AS $$
DECLARE
  v_row  absence_requests%ROWTYPE;
  v_type absence_types%ROWTYPE;
  v_docs INTEGER;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Decisión inválida: %', p_decision USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_row FROM absence_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ausencia no encontrada: %', p_id USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Solo se revisan ausencias pendientes (estado actual: %)', v_row.status
      USING ERRCODE = '23514';
  END IF;
  IF p_decision = 'REJECTED' AND p_comment IS NULL THEN
    RAISE EXCEPTION 'Debe indicar el motivo del rechazo' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_type FROM absence_types WHERE code = v_row.type_code;
  IF p_decision = 'APPROVED' AND v_type.requires_document THEN
    SELECT count(*) INTO v_docs FROM absence_documents WHERE absence_id = p_id;
    IF v_docs = 0 AND v_row.document_ref IS NULL THEN
      RAISE EXCEPTION 'El tipo % exige documento de respaldo antes de aprobar', v_row.type_code
        USING ERRCODE = '23514';
    END IF;
  END IF;

  UPDATE absence_requests
     SET status = p_decision,
         reviewed_by = p_reviewer_id,
         reviewed_by_name = COALESCE(NULLIF(btrim(p_reviewer_name), ''), 'sistema'),
         reviewed_at = now(),
         review_comment = p_comment
   WHERE id = p_id
   RETURNING * INTO v_row;

  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_vacation_approve(
  p_id UUID,
  p_reviewer_id UUID,
  p_reviewer_name TEXT,
  p_comment TEXT
) RETURNS absence_requests AS $$
DECLARE
  v_type TEXT;
BEGIN
  SELECT type_code INTO v_type FROM absence_requests WHERE id = p_id;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'Ausencia no encontrada: %', p_id USING ERRCODE = 'P0002';
  END IF;
  IF v_type <> 'Vac' THEN
    RAISE EXCEPTION 'La solicitud % no corresponde a vacaciones', p_id USING ERRCODE = '23514';
  END IF;
  RETURN sp_absence_review(p_id, 'APPROVED', p_comment, p_reviewer_id, p_reviewer_name);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_absence_cancel(
  p_id UUID,
  p_actor_id UUID,
  p_reason TEXT
) RETURNS absence_requests AS $$
DECLARE
  v_row absence_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM absence_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ausencia no encontrada: %', p_id USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status NOT IN ('PENDING', 'APPROVED') THEN
    RAISE EXCEPTION 'No se puede anular una ausencia en estado %', v_row.status
      USING ERRCODE = '23514';
  END IF;
  IF v_row.status = 'APPROVED' AND v_row.start_date <= current_date THEN
    RAISE EXCEPTION 'No se puede anular una ausencia ya iniciada' USING ERRCODE = '23514';
  END IF;

  UPDATE absence_requests
     SET status = 'CANCELLED',
         reviewed_by = p_actor_id,
         reviewed_by_name = COALESCE(reviewed_by_name, 'sistema'),
         reviewed_at = COALESCE(reviewed_at, now()),
         review_comment = concat_ws(' · ', review_comment, NULLIF(btrim(p_reason), ''))
   WHERE id = p_id
   RETURNING * INTO v_row;

  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_absence_summary(
  p_from DATE,
  p_to DATE,
  p_department_ids UUID[]
) RETURNS TABLE (
  worker_id UUID,
  department_id UUID,
  permits BIGINT,
  licenses BIGINT,
  vacations BIGINT,
  unjustified_days BIGINT,
  total_days BIGINT
) AS $$
BEGIN
  RETURN QUERY
  SELECT a.worker_id,
         a.department_id,
         COALESCE(sum(a.days_count) FILTER (WHERE a.type_code = 'PE'), 0)::bigint,
         COALESCE(sum(a.days_count) FILTER (WHERE a.type_code = 'LIC'), 0)::bigint,
         COALESCE(sum(a.days_count) FILTER (WHERE a.type_code = 'Vac'), 0)::bigint,
         COALESCE(sum(a.days_count) FILTER (WHERE a.type_code = 'AS'), 0)::bigint,
         COALESCE(sum(a.days_count), 0)::bigint
    FROM absence_requests a
   WHERE a.status = 'APPROVED'
     AND a.start_date <= p_to
     AND a.end_date >= p_from
     AND (p_department_ids IS NULL OR a.department_id = ANY(p_department_ids))
   GROUP BY a.worker_id, a.department_id
   ORDER BY a.department_id, a.worker_id;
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
CREATE VIEW v_absence_full AS
SELECT a.id, a.worker_id, a.department_id, a.type_code, t.name AS type_name,
       t.category, t.requires_document, t.color, a.start_date, a.end_date, a.days_count,
       a.reason, a.status, a.requested_by, a.requested_by_name, a.reviewed_by,
       a.reviewed_by_name, a.reviewed_at, a.review_comment, a.document_ref,
       a.external_ref, a.version, a.created_at, a.updated_at,
       (SELECT count(*) FROM absence_documents d WHERE d.absence_id = a.id) AS document_count
  FROM absence_requests a
  JOIN absence_types t ON t.code = a.type_code;

CREATE VIEW v_absence_pending AS
SELECT * FROM v_absence_full WHERE status = 'PENDING';

CREATE VIEW v_absence_calendar AS
SELECT worker_id, department_id, type_code, status, start_date, end_date, days_count
  FROM absence_requests
 WHERE status IN ('PENDING', 'APPROVED');
