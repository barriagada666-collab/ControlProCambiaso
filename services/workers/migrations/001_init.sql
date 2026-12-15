-- ===========================================================================
-- Workers Service · workers_db · Migración 001
-- Trabajadores y organización: departamentos, áreas, cargos, jornadas, turnos.
-- PostgreSQL 16+. Zona horaria de sesión: UTC. Instantes en TIMESTAMPTZ.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Catálogos
-- ---------------------------------------------------------------------------
CREATE TABLE departments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code        TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{2,20}$'),
  name        TEXT NOT NULL UNIQUE CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT '',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID,
  updated_by  UUID
);

CREATE TABLE areas (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  code          TEXT NOT NULL CHECK (code ~ '^[A-Z0-9_-]{2,20}$'),
  name          TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  description   TEXT NOT NULL DEFAULT '',
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    UUID,
  updated_by    UUID,
  UNIQUE (department_id, code),
  UNIQUE (department_id, name)
);

CREATE TABLE positions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code        TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{2,20}$'),
  name        TEXT NOT NULL UNIQUE CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT '',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID,
  updated_by  UUID
);

CREATE TABLE contract_types (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

INSERT INTO contract_types (code, name) VALUES
  ('INDEFINIDO', 'Indefinido'),
  ('PLAZO_FIJO', 'Plazo fijo'),
  ('OBRA_FAENA', 'Obra o faena'),
  ('HONORARIOS', 'Honorarios'),
  ('PART_TIME', 'Part-time');

CREATE TABLE labor_statuses (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

INSERT INTO labor_statuses (code, name) VALUES
  ('ACTIVO', 'Activo'),
  ('INACTIVO', 'Inactivo'),
  ('LICENCIA', 'Con licencia'),
  ('FINIQUITO', 'Finiquito');

CREATE TABLE shifts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL UNIQUE CHECK (length(btrim(name)) BETWEEN 2 AND 60),
  start_time        TIME NOT NULL,
  end_time          TIME NOT NULL,
  tolerance_minutes SMALLINT NOT NULL DEFAULT 10 CHECK (tolerance_minutes BETWEEN 0 AND 120),
  break_minutes     SMALLINT NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 240),
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by        UUID,
  updated_by        UUID,
  CHECK (start_time <> end_time)
);

INSERT INTO shifts (name, start_time, end_time, tolerance_minutes, break_minutes) VALUES
  ('Mañana', '08:00', '17:00', 10, 60),
  ('Tarde', '14:00', '22:00', 10, 30),
  ('Noche', '22:00', '06:00', 10, 30),
  ('Rotativo', '08:00', '20:00', 15, 60);

-- Jornada semanal: días ISO 1=lunes .. 7=domingo.
CREATE TABLE schedules (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  shift_id    UUID NOT NULL REFERENCES shifts(id) ON DELETE RESTRICT,
  weekdays    SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  UUID,
  updated_by  UUID,
  CHECK (cardinality(weekdays) BETWEEN 1 AND 7),
  CHECK (weekdays <@ ARRAY[1,2,3,4,5,6,7]::SMALLINT[])
);

-- ---------------------------------------------------------------------------
-- Trabajadores
-- ---------------------------------------------------------------------------
CREATE TABLE workers (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rut              TEXT NOT NULL UNIQUE,
  first_name       TEXT NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 80),
  last_name        TEXT NOT NULL CHECK (length(btrim(last_name)) BETWEEN 1 AND 80),
  second_last_name TEXT CHECK (second_last_name IS NULL OR length(btrim(second_last_name)) BETWEEN 1 AND 80),
  full_name        TEXT NOT NULL DEFAULT '',
  email            TEXT CHECK (email IS NULL OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone            TEXT CHECK (phone IS NULL OR phone ~ '^[+0-9 ()-]{6,25}$'),
  birth_date       DATE,
  hire_date        DATE NOT NULL,
  termination_date DATE,
  department_id    UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  area_id          UUID REFERENCES areas(id) ON DELETE RESTRICT,
  position_id      UUID NOT NULL REFERENCES positions(id) ON DELETE RESTRICT,
  contract_type    TEXT NOT NULL REFERENCES contract_types(code) ON DELETE RESTRICT,
  labor_status     TEXT NOT NULL REFERENCES labor_statuses(code) ON DELETE RESTRICT DEFAULT 'ACTIVO',
  supervisor_id    UUID REFERENCES workers(id) ON DELETE SET NULL,
  schedule_id      UUID REFERENCES schedules(id) ON DELETE SET NULL,
  photo_url        TEXT,
  observations     TEXT NOT NULL DEFAULT '',
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by       UUID,
  updated_by       UUID,
  CHECK (termination_date IS NULL OR termination_date >= hire_date),
  CHECK (birth_date IS NULL OR birth_date < hire_date),
  CHECK (supervisor_id IS NULL OR supervisor_id <> id)
);

CREATE INDEX idx_workers_department ON workers (department_id) WHERE active;
CREATE INDEX idx_workers_area ON workers (area_id) WHERE active;
CREATE INDEX idx_workers_supervisor ON workers (supervisor_id) WHERE active;
CREATE INDEX idx_workers_active_name ON workers (active, last_name, first_name);
CREATE INDEX idx_workers_hire_date ON workers (hire_date);

CREATE TABLE worker_history (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  worker_id   UUID NOT NULL,
  operation   TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE')),
  version     INTEGER NOT NULL,
  before      JSONB,
  after       JSONB NOT NULL,
  changed_by  UUID,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_worker_history_worker ON worker_history (worker_id, changed_at DESC);

-- ---------------------------------------------------------------------------
-- Auditoría local (outbox): el Audit Service la consume después.
-- ---------------------------------------------------------------------------
CREATE TABLE audit_outbox (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service        TEXT NOT NULL DEFAULT 'workers',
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
    TG_TABLE_NAME,
    TG_OP,
    v_record,
    v_before,
    v_after,
    NULLIF(current_setting('app.user_id', true), '')::uuid,
    NULLIF(current_setting('app.correlation_id', true), '')
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_set_updated_at() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Valida el dígito verificador del RUT chileno (módulo 11, factores 2..7).
CREATE OR REPLACE FUNCTION fn_rut_dv(p_body TEXT) RETURNS TEXT
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_sum  INTEGER := 0;
  v_mult INTEGER := 2;
  v_dv   INTEGER;
  i      INTEGER;
BEGIN
  IF p_body !~ '^[0-9]{7,8}$' THEN
    RETURN '?';
  END IF;
  FOR i IN REVERSE length(p_body)..1 LOOP
    v_sum := v_sum + substr(p_body, i, 1)::integer * v_mult;
    v_mult := CASE WHEN v_mult = 7 THEN 2 ELSE v_mult + 1 END;
  END LOOP;
  v_dv := 11 - (v_sum % 11);
  RETURN CASE v_dv WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE v_dv::text END;
END;
$$;

CREATE OR REPLACE FUNCTION fn_normalize_rut(p_rut TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN btrim(COALESCE(p_rut, '')) = '' THEN ''
    ELSE
      left(upper(regexp_replace(p_rut, '[^0-9Kk]', '', 'g')),
           length(regexp_replace(p_rut, '[^0-9Kk]', '', 'g')) - 1)
      || '-' ||
      right(upper(regexp_replace(p_rut, '[^0-9Kk]', '', 'g')), 1)
  END;
$$;

CREATE OR REPLACE FUNCTION fn_rut_valid(p_rut TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_rut ~ '^[0-9]{7,8}-[0-9K]$'
     AND fn_rut_dv(split_part(p_rut, '-', 1)) = split_part(p_rut, '-', 2);
$$;

CREATE OR REPLACE FUNCTION fn_worker_normalize() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.rut := fn_normalize_rut(NEW.rut);
  NEW.first_name := btrim(NEW.first_name);
  NEW.last_name := btrim(NEW.last_name);
  NEW.second_last_name := NULLIF(btrim(COALESCE(NEW.second_last_name, '')), '');
  NEW.full_name := btrim(concat_ws(' ', NEW.first_name, NEW.last_name, NEW.second_last_name));
  NEW.email := NULLIF(lower(btrim(COALESCE(NEW.email, ''))), '');
  IF NOT fn_rut_valid(NEW.rut) THEN
    RAISE EXCEPTION 'RUT inválido: %', NEW.rut USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fn_worker_history() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO worker_history (worker_id, operation, version, before, after, changed_by)
  VALUES (
    NEW.id,
    TG_OP,
    NEW.version,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END,
    to_jsonb(NEW),
    NULLIF(current_setting('app.user_id', true), '')::uuid
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fn_worker_forbid_delete() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Los trabajadores no se eliminan físicamente: use la baja lógica (active = false)'
    USING ERRCODE = '23503';
END;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
CREATE TRIGGER trg_departments_updated_at BEFORE UPDATE ON departments
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_areas_updated_at BEFORE UPDATE ON areas
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_positions_updated_at BEFORE UPDATE ON positions
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_shifts_updated_at BEFORE UPDATE ON shifts
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_schedules_updated_at BEFORE UPDATE ON schedules
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
CREATE TRIGGER trg_workers_updated_at BEFORE UPDATE ON workers
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

CREATE TRIGGER trg_workers_normalize BEFORE INSERT OR UPDATE ON workers
  FOR EACH ROW EXECUTE FUNCTION fn_worker_normalize();
CREATE TRIGGER trg_workers_history AFTER INSERT OR UPDATE ON workers
  FOR EACH ROW EXECUTE FUNCTION fn_worker_history();
CREATE TRIGGER trg_workers_forbid_delete BEFORE DELETE ON workers
  FOR EACH ROW EXECUTE FUNCTION fn_worker_forbid_delete();

CREATE TRIGGER trg_workers_audit AFTER INSERT OR UPDATE OR DELETE ON workers
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();
CREATE TRIGGER trg_departments_audit AFTER INSERT OR UPDATE OR DELETE ON departments
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();
CREATE TRIGGER trg_areas_audit AFTER INSERT OR UPDATE OR DELETE ON areas
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();
CREATE TRIGGER trg_positions_audit AFTER INSERT OR UPDATE OR DELETE ON positions
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();
CREATE TRIGGER trg_shifts_audit AFTER INSERT OR UPDATE OR DELETE ON shifts
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();
CREATE TRIGGER trg_schedules_audit AFTER INSERT OR UPDATE OR DELETE ON schedules
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row();

-- ---------------------------------------------------------------------------
-- Funciones de negocio
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_worker_create(
  p_id              UUID,
  p_rut             TEXT,
  p_first_name      TEXT,
  p_last_name       TEXT,
  p_second_last_name TEXT,
  p_email           TEXT,
  p_phone           TEXT,
  p_birth_date      DATE,
  p_hire_date       DATE,
  p_department_id   UUID,
  p_area_id         UUID,
  p_position_id     UUID,
  p_contract_type   TEXT,
  p_labor_status    TEXT,
  p_supervisor_id   UUID,
  p_schedule_id     UUID,
  p_observations    TEXT,
  p_created_by      UUID
) RETURNS workers
LANGUAGE plpgsql AS $$
DECLARE
  v_worker workers;
  v_area_department UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM departments WHERE id = p_department_id AND active) THEN
    RAISE EXCEPTION 'Departamento inexistente o inactivo' USING ERRCODE = '23503';
  END IF;
  IF p_area_id IS NOT NULL THEN
    SELECT department_id INTO v_area_department FROM areas WHERE id = p_area_id AND active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Área inexistente o inactiva' USING ERRCODE = '23503';
    END IF;
    IF v_area_department <> p_department_id THEN
      RAISE EXCEPTION 'El área no pertenece al departamento indicado' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM positions WHERE id = p_position_id AND active) THEN
    RAISE EXCEPTION 'Cargo inexistente o inactivo' USING ERRCODE = '23503';
  END IF;
  IF p_supervisor_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workers WHERE id = p_supervisor_id AND active
  ) THEN
    RAISE EXCEPTION 'Supervisor inexistente o inactivo' USING ERRCODE = '23503';
  END IF;
  IF p_schedule_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM schedules WHERE id = p_schedule_id AND active
  ) THEN
    RAISE EXCEPTION 'Jornada inexistente o inactiva' USING ERRCODE = '23503';
  END IF;
  IF p_hire_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'La fecha de ingreso no puede ser futura' USING ERRCODE = '23514';
  END IF;

  INSERT INTO workers (
    id, rut, first_name, last_name, second_last_name, email, phone, birth_date, hire_date,
    department_id, area_id, position_id, contract_type, labor_status, supervisor_id,
    schedule_id, observations, created_by, updated_by
  ) VALUES (
    p_id, p_rut, p_first_name, p_last_name, p_second_last_name, p_email, p_phone, p_birth_date,
    p_hire_date, p_department_id, p_area_id, p_position_id, p_contract_type,
    COALESCE(p_labor_status, 'ACTIVO'), p_supervisor_id, p_schedule_id,
    COALESCE(p_observations, ''), p_created_by, p_created_by
  )
  RETURNING * INTO v_worker;
  RETURN v_worker;
END;
$$;

CREATE OR REPLACE FUNCTION sp_worker_update(
  p_id              UUID,
  p_first_name      TEXT,
  p_last_name       TEXT,
  p_second_last_name TEXT,
  p_email           TEXT,
  p_phone           TEXT,
  p_birth_date      DATE,
  p_department_id   UUID,
  p_area_id         UUID,
  p_position_id     UUID,
  p_contract_type   TEXT,
  p_labor_status    TEXT,
  p_supervisor_id   UUID,
  p_schedule_id     UUID,
  p_observations    TEXT,
  p_updated_by      UUID
) RETURNS workers
LANGUAGE plpgsql AS $$
DECLARE
  v_worker workers;
  v_area_department UUID;
BEGIN
  SELECT * INTO v_worker FROM workers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trabajador % no encontrado', p_id USING ERRCODE = 'P0002';
  END IF;
  IF p_supervisor_id = p_id THEN
    RAISE EXCEPTION 'Un trabajador no puede ser su propio supervisor' USING ERRCODE = '23514';
  END IF;
  IF p_area_id IS NOT NULL THEN
    SELECT department_id INTO v_area_department FROM areas WHERE id = p_area_id AND active;
    IF NOT FOUND OR v_area_department <> p_department_id THEN
      RAISE EXCEPTION 'El área no pertenece al departamento indicado' USING ERRCODE = '23514';
    END IF;
  END IF;

  UPDATE workers
     SET first_name = p_first_name,
         last_name = p_last_name,
         second_last_name = p_second_last_name,
         email = p_email,
         phone = p_phone,
         birth_date = p_birth_date,
         department_id = p_department_id,
         area_id = p_area_id,
         position_id = p_position_id,
         contract_type = p_contract_type,
         labor_status = p_labor_status,
         supervisor_id = p_supervisor_id,
         schedule_id = p_schedule_id,
         observations = COALESCE(p_observations, ''),
         version = version + 1,
         updated_by = p_updated_by
   WHERE id = p_id
  RETURNING * INTO v_worker;
  RETURN v_worker;
END;
$$;

CREATE OR REPLACE FUNCTION sp_worker_deactivate(p_id UUID, p_updated_by UUID)
RETURNS workers
LANGUAGE plpgsql AS $$
DECLARE
  v_worker workers;
BEGIN
  UPDATE workers
     SET active = FALSE,
         labor_status = 'INACTIVO',
         termination_date = COALESCE(termination_date, CURRENT_DATE),
         version = version + 1,
         updated_by = p_updated_by
   WHERE id = p_id AND active
  RETURNING * INTO v_worker;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trabajador % no encontrado o ya inactivo', p_id USING ERRCODE = 'P0002';
  END IF;
  RETURN v_worker;
END;
$$;

CREATE OR REPLACE FUNCTION sp_worker_reactivate(p_id UUID, p_updated_by UUID)
RETURNS workers
LANGUAGE plpgsql AS $$
DECLARE
  v_worker workers;
BEGIN
  UPDATE workers
     SET active = TRUE,
         labor_status = 'ACTIVO',
         termination_date = NULL,
         version = version + 1,
         updated_by = p_updated_by
   WHERE id = p_id AND NOT active
  RETURNING * INTO v_worker;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trabajador % no encontrado o ya activo', p_id USING ERRCODE = 'P0002';
  END IF;
  RETURN v_worker;
END;
$$;

-- ---------------------------------------------------------------------------
-- Vistas
-- ---------------------------------------------------------------------------
CREATE VIEW v_workers_full AS
SELECT w.id, w.rut, w.first_name, w.last_name, w.second_last_name, w.full_name,
       w.email, w.phone, w.birth_date, w.hire_date, w.termination_date,
       w.department_id, d.name AS department_name, d.code AS department_code,
       w.area_id, a.name AS area_name,
       w.position_id, p.name AS position_name,
       w.contract_type, ct.name AS contract_type_name,
       w.labor_status, ls.name AS labor_status_name,
       w.supervisor_id, s.full_name AS supervisor_name,
       w.schedule_id, sc.name AS schedule_name,
       w.photo_url, w.observations, w.active, w.version,
       w.created_at, w.updated_at
  FROM workers w
  JOIN departments d ON d.id = w.department_id
  LEFT JOIN areas a ON a.id = w.area_id
  JOIN positions p ON p.id = w.position_id
  JOIN contract_types ct ON ct.code = w.contract_type
  JOIN labor_statuses ls ON ls.code = w.labor_status
  LEFT JOIN workers s ON s.id = w.supervisor_id
  LEFT JOIN schedules sc ON sc.id = w.schedule_id;

CREATE VIEW v_department_summary AS
SELECT d.id AS department_id, d.code, d.name,
       count(w.id) FILTER (WHERE w.active) AS active_workers,
       count(w.id) FILTER (WHERE NOT w.active) AS inactive_workers
  FROM departments d
  LEFT JOIN workers w ON w.department_id = d.id
 GROUP BY d.id, d.code, d.name;
