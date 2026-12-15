-- audit_db: registro inmutable de auditoría y trazabilidad del ecosistema.
-- Cada microservicio envía sus eventos por POST /internal/audit; este servicio
-- nunca recibe escrituras de negocio de otros dominios.

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  service TEXT NOT NULL,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  user_id UUID,
  username TEXT NOT NULL DEFAULT 'sistema',
  role TEXT NOT NULL DEFAULT 'SERVICE',
  result TEXT NOT NULL DEFAULT 'OK',
  reason TEXT,
  ip TEXT,
  correlation_id TEXT,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_service_chk CHECK (length(btrim(service)) > 0),
  CONSTRAINT audit_events_module_chk CHECK (length(btrim(module)) > 0),
  CONSTRAINT audit_events_action_chk CHECK (length(btrim(action)) > 0),
  CONSTRAINT audit_events_entity_chk CHECK (length(btrim(entity)) > 0),
  CONSTRAINT audit_events_result_chk CHECK (result IN ('OK', 'ERROR'))
);

COMMENT ON TABLE audit_events IS 'Bitácora inmutable de operaciones; solo se agregan filas.';
COMMENT ON COLUMN audit_events.before_data IS 'Estado anterior de la entidad (JSON), sin datos sensibles.';
COMMENT ON COLUMN audit_events.after_data IS 'Estado posterior o metadatos de la operación (JSON).';

CREATE INDEX idx_audit_events_occurred ON audit_events (occurred_at DESC);
CREATE INDEX idx_audit_events_service_time ON audit_events (service, occurred_at DESC);
CREATE INDEX idx_audit_events_module_time ON audit_events (module, occurred_at DESC);
CREATE INDEX idx_audit_events_entity ON audit_events (entity, entity_id, occurred_at DESC);
CREATE INDEX idx_audit_events_user ON audit_events (user_id, occurred_at DESC)
  WHERE user_id IS NOT NULL;
CREATE INDEX idx_audit_events_correlation ON audit_events (correlation_id)
  WHERE correlation_id IS NOT NULL;
CREATE INDEX idx_audit_events_errors ON audit_events (occurred_at DESC)
  WHERE result = 'ERROR';
CREATE INDEX idx_audit_events_after_gin ON audit_events USING GIN (after_data jsonb_path_ops);

-- Los registros de auditoría son inmutables: ni siquiera un administrador puede
-- reescribir la historia. La retención se resuelve con respaldo + reciclaje
-- operacional del clúster, nunca editando filas.
CREATE OR REPLACE FUNCTION fn_audit_events_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'El registro de auditoría es inmutable (% no permitido)', TG_OP
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_events_immutable
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION fn_audit_events_immutable();

-- Ingesta idempotente por correlación + acción + entidad: un reintento del mismo
-- evento (por ejemplo un timeout de red del cliente) no duplica la bitácora.
CREATE OR REPLACE FUNCTION sp_audit_record(
  p_service TEXT,
  p_module TEXT,
  p_action TEXT,
  p_entity TEXT,
  p_entity_id TEXT,
  p_user_id UUID,
  p_username TEXT,
  p_role TEXT,
  p_result TEXT,
  p_reason TEXT,
  p_ip TEXT,
  p_correlation_id TEXT,
  p_before JSONB,
  p_after JSONB
) RETURNS audit_events AS $$
DECLARE
  v_row audit_events%ROWTYPE;
BEGIN
  IF p_correlation_id IS NOT NULL THEN
    SELECT * INTO v_row
      FROM audit_events
     WHERE correlation_id = p_correlation_id
       AND service = p_service
       AND action = p_action
       AND entity = p_entity
       AND COALESCE(entity_id, '') = COALESCE(p_entity_id, '')
     ORDER BY occurred_at
     LIMIT 1;
    IF FOUND THEN
      RETURN v_row;
    END IF;
  END IF;

  INSERT INTO audit_events (
    service, module, action, entity, entity_id, user_id, username, role,
    result, reason, ip, correlation_id, before_data, after_data
  ) VALUES (
    p_service, p_module, p_action, p_entity, p_entity_id, p_user_id,
    COALESCE(NULLIF(btrim(p_username), ''), 'sistema'),
    COALESCE(NULLIF(btrim(p_role), ''), 'SERVICE'),
    COALESCE(p_result, 'OK'), p_reason, p_ip, p_correlation_id, p_before, p_after
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

-- Resumen agregado para el tablero de auditoría.
CREATE OR REPLACE FUNCTION sp_audit_stats(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS JSONB AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF p_from > p_to THEN
    RAISE EXCEPTION 'El rango de fechas está invertido' USING ERRCODE = '22007';
  END IF;

  SELECT jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to),
    'total', (SELECT count(*) FROM audit_events WHERE occurred_at BETWEEN p_from AND p_to),
    'errors', (SELECT count(*) FROM audit_events WHERE occurred_at BETWEEN p_from AND p_to AND result = 'ERROR'),
    'byService', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('service', service, 'total', total, 'errors', errors) ORDER BY total DESC)
        FROM (
          SELECT service,
                 count(*) AS total,
                 count(*) FILTER (WHERE result = 'ERROR') AS errors
            FROM audit_events
           WHERE occurred_at BETWEEN p_from AND p_to
           GROUP BY service
        ) s
    ), '[]'::jsonb),
    'byModule', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('module', module, 'total', total) ORDER BY total DESC)
        FROM (
          SELECT module, count(*) AS total
            FROM audit_events
           WHERE occurred_at BETWEEN p_from AND p_to
           GROUP BY module
        ) m
    ), '[]'::jsonb),
    'byResult', COALESCE((
      SELECT jsonb_object_agg(result, total)
        FROM (
          SELECT result, count(*) AS total
            FROM audit_events
           WHERE occurred_at BETWEEN p_from AND p_to
           GROUP BY result
        ) r
    ), '{}'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE VIEW v_audit_events_full AS
SELECT id, occurred_at, service, module, action, entity, entity_id, user_id, username,
       role, result, reason, ip, correlation_id, before_data, after_data
  FROM audit_events;

CREATE OR REPLACE VIEW v_audit_recent_errors AS
SELECT id, occurred_at, service, module, action, entity, entity_id, username, reason,
       correlation_id
  FROM audit_events
 WHERE result = 'ERROR'
 ORDER BY occurred_at DESC;

CREATE OR REPLACE VIEW v_audit_service_daily AS
SELECT service,
       date_trunc('day', occurred_at)::date AS day,
       count(*) AS total,
       count(*) FILTER (WHERE result = 'ERROR') AS errors
  FROM audit_events
 GROUP BY service, date_trunc('day', occurred_at)::date;
