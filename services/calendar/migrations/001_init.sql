-- calendar_db · Microservicio de turnos, feriados y Carta Gantt
-- Base independiente: trabajadores y departamentos se referencian por UUID externo.
SET timezone = 'UTC';

-- ---------------------------------------------------------------------------
-- Turnos y horarios
-- ---------------------------------------------------------------------------
CREATE TABLE shifts (
  id               UUID PRIMARY KEY,
  code             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  start_time       TIME NOT NULL,
  end_time         TIME NOT NULL,
  crosses_midnight BOOLEAN NOT NULL DEFAULT FALSE,
  break_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  color            TEXT NOT NULL DEFAULT '#0EA5E9',
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT shift_time_valid CHECK (crosses_midnight OR end_time > start_time),
  CONSTRAINT shift_break_reasonable CHECK (break_minutes <= 480)
);

CREATE TABLE shift_assignments (
  id            UUID PRIMARY KEY,
  worker_id     UUID NOT NULL,
  department_id UUID NOT NULL,
  shift_id      UUID NOT NULL REFERENCES shifts(id),
  weekday       SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  valid_from    DATE NOT NULL,
  valid_to      DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assignment_dates_valid CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT assignment_unique_start UNIQUE (worker_id, weekday, valid_from)
);

CREATE INDEX shift_assignments_worker_idx ON shift_assignments (worker_id, weekday, valid_from);
CREATE INDEX shift_assignments_department_idx ON shift_assignments (department_id);
CREATE INDEX shift_assignments_shift_idx ON shift_assignments (shift_id);

-- ---------------------------------------------------------------------------
-- Feriados
-- ---------------------------------------------------------------------------
CREATE TABLE holidays (
  id           UUID PRIMARY KEY,
  holiday_date DATE NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'CIVIL'
                 CHECK (kind IN ('CIVIL', 'RELIGIOSO', 'INSTITUCIONAL', 'REGIONAL')),
  is_workday   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX holidays_date_idx ON holidays (holiday_date);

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
CREATE OR REPLACE FUNCTION fn_calendar_touch() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_shifts_touch BEFORE UPDATE ON shifts
  FOR EACH ROW EXECUTE FUNCTION fn_calendar_touch();
CREATE TRIGGER trg_assignments_touch BEFORE UPDATE ON shift_assignments
  FOR EACH ROW EXECUTE FUNCTION fn_calendar_touch();
CREATE TRIGGER trg_holidays_touch BEFORE UPDATE ON holidays
  FOR EACH ROW EXECUTE FUNCTION fn_calendar_touch();

CREATE OR REPLACE FUNCTION fn_calendar_audit() RETURNS TRIGGER AS $$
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

CREATE TRIGGER trg_shifts_audit AFTER INSERT OR UPDATE OR DELETE ON shifts
  FOR EACH ROW EXECUTE FUNCTION fn_calendar_audit();
CREATE TRIGGER trg_assignments_audit AFTER INSERT OR UPDATE OR DELETE ON shift_assignments
  FOR EACH ROW EXECUTE FUNCTION fn_calendar_audit();
CREATE TRIGGER trg_holidays_audit AFTER INSERT OR UPDATE OR DELETE ON holidays
  FOR EACH ROW EXECUTE FUNCTION fn_calendar_audit();

-- ---------------------------------------------------------------------------
-- Funciones almacenadas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_shift_create(
  p_id UUID,
  p_code TEXT,
  p_name TEXT,
  p_start TIME,
  p_end TIME,
  p_break INTEGER,
  p_color TEXT
) RETURNS shifts AS $$
DECLARE
  v_row shifts%ROWTYPE;
BEGIN
  INSERT INTO shifts (id, code, name, start_time, end_time, crosses_midnight, break_minutes, color)
  VALUES (
    p_id, upper(btrim(p_code)), btrim(p_name), p_start, p_end,
    p_end <= p_start, p_break, COALESCE(NULLIF(btrim(p_color), ''), '#0EA5E9')
  )
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_shift_update(
  p_id UUID,
  p_name TEXT,
  p_start TIME,
  p_end TIME,
  p_break INTEGER,
  p_color TEXT,
  p_active BOOLEAN
) RETURNS shifts AS $$
DECLARE
  v_row shifts%ROWTYPE;
BEGIN
  UPDATE shifts
     SET name = btrim(p_name),
         start_time = p_start,
         end_time = p_end,
         crosses_midnight = p_end <= p_start,
         break_minutes = p_break,
         color = COALESCE(NULLIF(btrim(p_color), ''), color),
         active = p_active
   WHERE id = p_id
   RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Turno no encontrado: %', p_id USING ERRCODE = 'P0002';
  END IF;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_shift_assign(
  p_id UUID,
  p_worker_id UUID,
  p_department_id UUID,
  p_shift_id UUID,
  p_weekday SMALLINT,
  p_valid_from DATE,
  p_valid_to DATE
) RETURNS shift_assignments AS $$
DECLARE
  v_row shift_assignments%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM shifts WHERE id = p_shift_id AND active) THEN
    RAISE EXCEPTION 'El turno no existe o está inactivo' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM shift_assignments a
     WHERE a.worker_id = p_worker_id
       AND a.weekday = p_weekday
       AND daterange(a.valid_from, COALESCE(a.valid_to, 'infinity'::date), '[]')
           && daterange(p_valid_from, COALESCE(p_valid_to, 'infinity'::date), '[]')
  ) THEN
    RAISE EXCEPTION 'El trabajador ya tiene un turno asignado en ese día y período'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO shift_assignments
    (id, worker_id, department_id, shift_id, weekday, valid_from, valid_to)
  VALUES (p_id, p_worker_id, p_department_id, p_shift_id, p_weekday, p_valid_from, p_valid_to)
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_holiday_upsert(
  p_id UUID,
  p_date DATE,
  p_name TEXT,
  p_kind TEXT,
  p_is_workday BOOLEAN
) RETURNS holidays AS $$
DECLARE
  v_row holidays%ROWTYPE;
BEGIN
  INSERT INTO holidays (id, holiday_date, name, kind, is_workday)
  VALUES (p_id, p_date, btrim(p_name), p_kind, p_is_workday)
  ON CONFLICT (holiday_date) DO UPDATE
    SET name = EXCLUDED.name,
        kind = EXCLUDED.kind,
        is_workday = EXCLUDED.is_workday
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sp_calendar_days(p_from DATE, p_to DATE)
RETURNS TABLE (
  day DATE,
  weekday SMALLINT,
  is_weekend BOOLEAN,
  holiday_name TEXT,
  holiday_kind TEXT,
  is_workday BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  SELECT d::date,
         EXTRACT(ISODOW FROM d)::smallint,
         EXTRACT(ISODOW FROM d) IN (6, 7),
         h.name,
         h.kind,
         COALESCE(h.is_workday, EXTRACT(ISODOW FROM d) NOT IN (6, 7))
    FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') AS d
    LEFT JOIN holidays h ON h.holiday_date = d::date
   ORDER BY d;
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
CREATE VIEW v_shift_assignments AS
SELECT a.id, a.worker_id, a.department_id, a.shift_id, s.code AS shift_code,
       s.name AS shift_name, s.start_time, s.end_time, s.crosses_midnight,
       a.weekday, a.valid_from, a.valid_to, s.active AS shift_active
  FROM shift_assignments a
  JOIN shifts s ON s.id = a.shift_id;

CREATE VIEW v_holidays AS
SELECT id, holiday_date, name, kind, is_workday
  FROM holidays ORDER BY holiday_date;
