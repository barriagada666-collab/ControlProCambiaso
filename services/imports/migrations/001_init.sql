-- imports_db · Microservicio de importaciones inteligentes y resolución de conflictos
-- Base independiente: trabajadores y asistencias se referencian por UUID externo.
SET timezone = 'UTC';

-- ---------------------------------------------------------------------------
-- Lotes de importación
-- ---------------------------------------------------------------------------
CREATE TABLE import_batches (
  id            UUID PRIMARY KEY,
  source_type   TEXT NOT NULL
                  CHECK (source_type IN ('XLSX', 'XLS', 'CSV', 'PDF', 'TXT', 'JSON', 'PASTE')),
  file_name     TEXT,
  checksum      TEXT NOT NULL UNIQUE,
  status        TEXT NOT NULL DEFAULT 'RECEIVED'
                  CHECK (status IN ('RECEIVED', 'ANALYZED', 'IN_REVIEW', 'COMMITTING', 'COMMITTED', 'FAILED')),
  total_rows    INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  valid_rows    INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows >= 0),
  duplicate_rows INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
  conflict_rows INTEGER NOT NULL DEFAULT 0 CHECK (conflict_rows >= 0),
  error_rows    INTEGER NOT NULL DEFAULT 0 CHECK (error_rows >= 0),
  summary       JSONB NOT NULL DEFAULT '{}'::jsonb,
  result        JSONB,
  error_message TEXT,
  created_by    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  committed_by  UUID,
  committed_at  TIMESTAMPTZ,
  CONSTRAINT batch_commit_consistent CHECK (
    (status = 'COMMITTED' AND committed_at IS NOT NULL) OR status <> 'COMMITTED'
  )
);

CREATE INDEX import_batches_status_idx ON import_batches (status, created_at DESC);
CREATE INDEX import_batches_created_by_idx ON import_batches (created_by);
CREATE INDEX import_batches_pending_idx ON import_batches (updated_at DESC)
  WHERE status IN ('RECEIVED', 'ANALYZED', 'IN_REVIEW');

-- ---------------------------------------------------------------------------
-- Filas importadas
-- ---------------------------------------------------------------------------
CREATE TABLE import_rows (
  id                UUID PRIMARY KEY,
  batch_id          UUID NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  row_number        INTEGER NOT NULL CHECK (row_number > 0),
  raw_data          JSONB NOT NULL,
  normalized        JSONB NOT NULL DEFAULT '{}'::jsonb,
  worker_id         UUID,
  worker_rut        TEXT,
  worker_name       TEXT,
  work_date         DATE,
  status_raw        TEXT,
  status_code       TEXT CHECK (
    status_code IS NULL OR status_code IN ('P', 'AC', 'AS', 'AT', 'PE', 'LIC', 'LB', 'FE', 'Vac')
  ),
  check_in          TEXT,
  check_out         TEXT,
  kind              TEXT NOT NULL CHECK (kind IN ('NEW', 'DUPLICATE', 'CONFLICT', 'ERROR')),
  existing_data     JSONB,
  imported_data     JSONB,
  ai_recommendation TEXT,
  ai_reason         TEXT,
  decision          TEXT NOT NULL DEFAULT 'PENDING'
                      CHECK (decision IN ('PENDING', 'ACCEPT_IMPORTED', 'KEEP_EXISTING', 'EDITED',
                                          'MERGE', 'IGNORE', 'EXCLUDE', 'REVIEW')),
  decision_data     JSONB,
  decided_by        UUID,
  decided_at        TIMESTAMPTZ,
  import_result     JSONB,
  imported_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT import_row_unique_number UNIQUE (batch_id, row_number),
  CONSTRAINT import_row_worker_required CHECK (kind <> 'NEW' OR worker_id IS NOT NULL)
);

CREATE INDEX import_rows_batch_idx ON import_rows (batch_id, row_number);
CREATE INDEX import_rows_kind_idx ON import_rows (batch_id, kind, decision);
CREATE INDEX import_rows_worker_idx ON import_rows (worker_id, work_date)
  WHERE worker_id IS NOT NULL;
CREATE INDEX import_rows_pending_idx ON import_rows (batch_id)
  WHERE decision = 'PENDING' AND kind IN ('CONFLICT', 'ERROR');
CREATE INDEX import_rows_rut_idx ON import_rows (worker_rut);

-- ---------------------------------------------------------------------------
-- Historial de decisiones
-- ---------------------------------------------------------------------------
CREATE TABLE import_events (
  id         BIGSERIAL PRIMARY KEY,
  batch_id   UUID NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  row_id     UUID REFERENCES import_rows(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_id   UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX import_events_batch_idx ON import_events (batch_id, created_at DESC);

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
-- Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_imports_touch() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_import_batches_touch BEFORE UPDATE ON import_batches
  FOR EACH ROW EXECUTE FUNCTION fn_imports_touch();
CREATE TRIGGER trg_import_rows_touch BEFORE UPDATE ON import_rows
  FOR EACH ROW EXECUTE FUNCTION fn_imports_touch();

-- Un lote ya comprometido es histórico: no se puede borrar ni reabrir.
CREATE OR REPLACE FUNCTION fn_import_batch_guard() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'COMMITTED' THEN
      RAISE EXCEPTION 'No se puede eliminar un lote de importación ya comprometido';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'COMMITTED' AND NEW.status <> 'COMMITTED' THEN
    RAISE EXCEPTION 'No se puede reabrir un lote de importación comprometido';
  END IF;
  IF OLD.status = 'COMMITTED'
     AND (NEW.checksum <> OLD.checksum OR NEW.source_type <> OLD.source_type) THEN
    RAISE EXCEPTION 'No se puede modificar la identidad de un lote comprometido';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_import_batches_guard BEFORE UPDATE OR DELETE ON import_batches
  FOR EACH ROW EXECUTE FUNCTION fn_import_batch_guard();

CREATE OR REPLACE FUNCTION fn_import_row_guard() RETURNS TRIGGER AS $$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM import_batches WHERE id = OLD.batch_id;
  IF v_status = 'COMMITTED' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'No se puede eliminar una fila de un lote comprometido';
    END IF;
    IF NEW.decision <> OLD.decision OR NEW.imported_at IS DISTINCT FROM OLD.imported_at THEN
      RAISE EXCEPTION 'No se puede modificar una fila de un lote comprometido';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_import_rows_guard BEFORE UPDATE OR DELETE ON import_rows
  FOR EACH ROW EXECUTE FUNCTION fn_import_row_guard();

CREATE OR REPLACE FUNCTION fn_imports_audit() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO audit_outbox (table_name, operation, record_id, before_data, after_data, actor_id)
  VALUES (
    TG_TABLE_NAME,
    TG_OP,
    COALESCE(to_jsonb(NEW) ->> 'id', to_jsonb(OLD) ->> 'id'),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    NULL
  );
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_import_batches_audit AFTER INSERT OR UPDATE OR DELETE ON import_batches
  FOR EACH ROW EXECUTE FUNCTION fn_imports_audit();
CREATE TRIGGER trg_import_rows_audit AFTER INSERT OR UPDATE OR DELETE ON import_rows
  FOR EACH ROW EXECUTE FUNCTION fn_imports_audit();

-- ---------------------------------------------------------------------------
-- Funciones almacenadas
-- ---------------------------------------------------------------------------

-- Creación idempotente por checksum: repetir el mismo archivo devuelve el lote existente.
CREATE OR REPLACE FUNCTION sp_import_create_batch(
  p_id UUID,
  p_source_type TEXT,
  p_file_name TEXT,
  p_checksum TEXT,
  p_actor UUID
) RETURNS import_batches AS $$
DECLARE
  v_batch import_batches;
BEGIN
  INSERT INTO import_batches (id, source_type, file_name, checksum, created_by)
  VALUES (p_id, p_source_type, p_file_name, p_checksum, p_actor)
  ON CONFLICT (checksum) DO NOTHING
  RETURNING * INTO v_batch;

  IF v_batch.id IS NULL THEN
    SELECT * INTO v_batch FROM import_batches WHERE checksum = p_checksum;
  END IF;
  RETURN v_batch;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_import_add_row(
  p_id UUID,
  p_batch_id UUID,
  p_row_number INTEGER,
  p_raw_data JSONB,
  p_normalized JSONB,
  p_worker_id UUID,
  p_worker_rut TEXT,
  p_worker_name TEXT,
  p_work_date DATE,
  p_status_raw TEXT,
  p_status_code TEXT,
  p_check_in TEXT,
  p_check_out TEXT,
  p_kind TEXT,
  p_existing_data JSONB,
  p_imported_data JSONB,
  p_ai_recommendation TEXT,
  p_ai_reason TEXT
) RETURNS import_rows AS $$
DECLARE
  v_status TEXT;
  v_row import_rows;
BEGIN
  SELECT status INTO v_status FROM import_batches WHERE id = p_batch_id FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Lote de importación no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_status IN ('COMMITTING', 'COMMITTED') THEN
    RAISE EXCEPTION 'El lote ya no admite nuevas filas' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO import_rows (
    id, batch_id, row_number, raw_data, normalized, worker_id, worker_rut, worker_name,
    work_date, status_raw, status_code, check_in, check_out, kind, existing_data,
    imported_data, ai_recommendation, ai_reason
  ) VALUES (
    p_id, p_batch_id, p_row_number, p_raw_data, p_normalized, p_worker_id, p_worker_rut,
    p_worker_name, p_work_date, p_status_raw, p_status_code, p_check_in, p_check_out,
    p_kind, p_existing_data, p_imported_data, p_ai_recommendation, p_ai_reason
  ) RETURNING * INTO v_row;

  INSERT INTO import_events (batch_id, row_id, event_type, detail, actor_id)
  VALUES (p_batch_id, p_id, 'ROW_ADDED',
          jsonb_build_object('kind', p_kind, 'statusCode', p_status_code), NULL);
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

-- Recalcula los contadores del lote y decide si requiere revisión humana.
CREATE OR REPLACE FUNCTION sp_import_analyze(p_batch_id UUID) RETURNS import_batches AS $$
DECLARE
  v_batch import_batches;
BEGIN
  SELECT * INTO v_batch FROM import_batches WHERE id = p_batch_id FOR UPDATE;
  IF v_batch.id IS NULL THEN
    RAISE EXCEPTION 'Lote de importación no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_batch.status IN ('COMMITTING', 'COMMITTED') THEN
    RAISE EXCEPTION 'El lote ya fue procesado' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE kind = 'NEW'),
    count(*) FILTER (WHERE kind = 'DUPLICATE'),
    count(*) FILTER (WHERE kind = 'CONFLICT'),
    count(*) FILTER (WHERE kind = 'ERROR')
  INTO v_batch.total_rows, v_batch.valid_rows, v_batch.duplicate_rows,
       v_batch.conflict_rows, v_batch.error_rows
  FROM import_rows WHERE batch_id = p_batch_id;

  v_batch.status := CASE
    WHEN v_batch.conflict_rows > 0 OR v_batch.error_rows > 0 THEN 'IN_REVIEW'
    ELSE 'ANALYZED'
  END;
  v_batch.summary := jsonb_build_object(
    'total', v_batch.total_rows,
    'valid', v_batch.valid_rows,
    'duplicates', v_batch.duplicate_rows,
    'conflicts', v_batch.conflict_rows,
    'errors', v_batch.error_rows,
    'analyzedAt', now()
  );
  v_batch.updated_at := now();

  UPDATE import_batches SET
    status = v_batch.status,
    total_rows = v_batch.total_rows,
    valid_rows = v_batch.valid_rows,
    duplicate_rows = v_batch.duplicate_rows,
    conflict_rows = v_batch.conflict_rows,
    error_rows = v_batch.error_rows,
    summary = v_batch.summary
  WHERE id = p_batch_id
  RETURNING * INTO v_batch;

  INSERT INTO import_events (batch_id, event_type, detail)
  VALUES (p_batch_id, 'BATCH_ANALYZED', v_batch.summary);
  RETURN v_batch;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_import_resolve(
  p_row_id UUID,
  p_decision TEXT,
  p_data JSONB,
  p_actor UUID
) RETURNS import_rows AS $$
DECLARE
  v_row import_rows;
  v_status TEXT;
BEGIN
  SELECT * INTO v_row FROM import_rows WHERE id = p_row_id FOR UPDATE;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'Fila de importación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  SELECT status INTO v_status FROM import_batches WHERE id = v_row.batch_id FOR UPDATE;
  IF v_status IN ('COMMITTING', 'COMMITTED') THEN
    RAISE EXCEPTION 'El lote ya fue procesado' USING ERRCODE = 'P0001';
  END IF;
  IF p_decision NOT IN ('ACCEPT_IMPORTED', 'KEEP_EXISTING', 'EDITED', 'MERGE',
                        'IGNORE', 'EXCLUDE', 'REVIEW', 'PENDING') THEN
    RAISE EXCEPTION 'Decisión inválida: %', p_decision USING ERRCODE = 'P0001';
  END IF;

  UPDATE import_rows SET
    decision = p_decision,
    decision_data = p_data,
    decided_by = p_actor,
    decided_at = now()
  WHERE id = p_row_id
  RETURNING * INTO v_row;

  INSERT INTO import_events (batch_id, row_id, event_type, detail, actor_id)
  VALUES (v_row.batch_id, p_row_id, 'DECISION',
          jsonb_build_object('decision', p_decision, 'data', p_data), p_actor);
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

-- Bloquea el lote, exige que no queden conflictos pendientes y devuelve las
-- filas que se escribirán en el servicio de asistencia.
CREATE OR REPLACE FUNCTION sp_import_prepare_commit(p_batch_id UUID)
RETURNS SETOF import_rows AS $$
DECLARE
  v_batch import_batches;
  v_pending INTEGER;
BEGIN
  SELECT * INTO v_batch FROM import_batches WHERE id = p_batch_id FOR UPDATE;
  IF v_batch.id IS NULL THEN
    RAISE EXCEPTION 'Lote de importación no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_batch.status NOT IN ('ANALYZED', 'IN_REVIEW') THEN
    RAISE EXCEPTION 'El lote no está listo para comprometer (estado %)', v_batch.status
      USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_pending
  FROM import_rows
  WHERE batch_id = p_batch_id AND decision = 'PENDING' AND kind IN ('CONFLICT', 'ERROR');
  IF v_pending > 0 THEN
    RAISE EXCEPTION 'Existen % conflicto(s) sin resolver', v_pending USING ERRCODE = 'P0001';
  END IF;

  UPDATE import_batches SET status = 'COMMITTING' WHERE id = p_batch_id;
  INSERT INTO import_events (batch_id, event_type, detail)
  VALUES (p_batch_id, 'COMMIT_STARTED', '{}'::jsonb);

  RETURN QUERY
    SELECT * FROM import_rows
    WHERE batch_id = p_batch_id
      AND decision IN ('ACCEPT_IMPORTED', 'EDITED', 'MERGE')
    ORDER BY row_number;
END;
$$ LANGUAGE plpgsql;

-- Cierra la importación. Si el servicio destino falló, el lote vuelve a revisión
-- para poder reintentarse (la transacción remota ya hizo ROLLBACK).
CREATE OR REPLACE FUNCTION sp_import_finish(
  p_batch_id UUID,
  p_actor UUID,
  p_success BOOLEAN,
  p_result JSONB,
  p_error TEXT
) RETURNS import_batches AS $$
DECLARE
  v_batch import_batches;
  v_item JSONB;
BEGIN
  SELECT * INTO v_batch FROM import_batches WHERE id = p_batch_id FOR UPDATE;
  IF v_batch.id IS NULL THEN
    RAISE EXCEPTION 'Lote de importación no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_batch.status <> 'COMMITTING' THEN
    RAISE EXCEPTION 'El lote no está en proceso de compromiso' USING ERRCODE = 'P0001';
  END IF;

  IF p_success THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_result -> 'imported', '[]'::jsonb))
    LOOP
      UPDATE import_rows SET
        import_result = v_item,
        imported_at = now()
      WHERE id = (v_item ->> 'rowId')::uuid AND batch_id = p_batch_id;
    END LOOP;

    UPDATE import_batches SET
      status = 'COMMITTED',
      committed_at = now(),
      committed_by = p_actor,
      result = p_result,
      error_message = NULL
    WHERE id = p_batch_id
    RETURNING * INTO v_batch;

    INSERT INTO import_events (batch_id, event_type, detail, actor_id)
    VALUES (p_batch_id, 'COMMIT_SUCCEEDED', p_result, p_actor);
  ELSE
    UPDATE import_batches SET
      status = 'IN_REVIEW',
      error_message = p_error
    WHERE id = p_batch_id
    RETURNING * INTO v_batch;

    INSERT INTO import_events (batch_id, event_type, detail, actor_id)
    VALUES (p_batch_id, 'COMMIT_FAILED', jsonb_build_object('error', p_error), p_actor);
  END IF;
  RETURN v_batch;
END;
$$ LANGUAGE plpgsql;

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
CREATE OR REPLACE VIEW v_import_batch_summary AS
SELECT
  b.id,
  b.source_type,
  b.file_name,
  b.status,
  b.total_rows,
  b.valid_rows,
  b.duplicate_rows,
  b.conflict_rows,
  b.error_rows,
  count(r.id) FILTER (WHERE r.decision = 'PENDING' AND r.kind IN ('CONFLICT', 'ERROR')) AS pending_review,
  count(r.id) FILTER (WHERE r.decision IN ('ACCEPT_IMPORTED', 'EDITED', 'MERGE')) AS ready_to_import,
  b.summary,
  b.created_by,
  b.created_at,
  b.committed_at
FROM import_batches b
LEFT JOIN import_rows r ON r.batch_id = b.id
GROUP BY b.id;

CREATE OR REPLACE VIEW v_import_rows_full AS
SELECT
  r.*,
  b.source_type,
  b.file_name,
  b.status AS batch_status
FROM import_rows r
JOIN import_batches b ON b.id = r.batch_id;

CREATE OR REPLACE VIEW v_import_pending_conflicts AS
SELECT *
FROM v_import_rows_full
WHERE decision = 'PENDING' AND kind IN ('CONFLICT', 'ERROR')
ORDER BY batch_id, row_number;

CREATE OR REPLACE VIEW v_import_decision_stats AS
SELECT
  batch_id,
  decision,
  count(*) AS total
FROM import_rows
GROUP BY batch_id, decision;
