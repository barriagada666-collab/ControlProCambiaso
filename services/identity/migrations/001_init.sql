-- =============================================================================
-- Identity Service · auth_db
-- Usuarios, autenticación, roles y permisos (RBAC).
-- PostgreSQL 15+. Zona horaria de sesión: UTC (los instantes usan timestamptz).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Catálogos
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
  code        TEXT PRIMARY KEY CHECK (code IN ('ADMIN', 'SUPERVISOR', 'VIEWER')),
  name        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

INSERT INTO roles (code, name, description) VALUES
  ('ADMIN', 'Administrador', 'Control total del sistema'),
  ('SUPERVISOR', 'Supervisor', 'Gestión operativa del equipo asignado'),
  ('VIEWER', 'Visualizador', 'Acceso exclusivamente de consulta');

CREATE TABLE permissions (
  code        TEXT PRIMARY KEY,
  description TEXT NOT NULL
);

INSERT INTO permissions (code, description) VALUES
  ('auth:read', 'Consultar la propia identidad y sesión'),
  ('workers:read', 'Consultar trabajadores y su organización'),
  ('workers:write', 'Crear, editar y desactivar trabajadores'),
  ('attendance:read', 'Consultar asistencias y atrasos'),
  ('attendance:write', 'Registrar y corregir asistencias'),
  ('absences:read', 'Consultar inasistencias, permisos, licencias y vacaciones'),
  ('absences:write', 'Registrar inasistencias, permisos, licencias y vacaciones'),
  ('absences:approve', 'Revisar y aprobar solicitudes de ausencia'),
  ('calendar:read', 'Consultar turnos, feriados y Carta Gantt'),
  ('calendar:write', 'Administrar turnos, feriados y Carta Gantt'),
  ('imports:read', 'Consultar importaciones y sus resultados'),
  ('imports:write', 'Importar archivos y resolver conflictos'),
  ('ai:read', 'Consultar análisis de inteligencia artificial'),
  ('ai:run', 'Ejecutar análisis de inteligencia artificial'),
  ('reports:read', 'Consultar reportes y estadísticas'),
  ('reports:export', 'Exportar reportes'),
  ('users:manage', 'Administrar usuarios, perfiles y permisos'),
  ('catalogs:manage', 'Administrar catálogos del sistema'),
  ('audit:read', 'Consultar auditoría y trazabilidad'),
  ('settings:manage', 'Administrar la configuración del sistema'),
  ('backup:manage', 'Gestionar respaldos y restauración');

CREATE TABLE role_permissions (
  role_code       TEXT NOT NULL REFERENCES roles (code) ON DELETE CASCADE,
  permission_code TEXT NOT NULL REFERENCES permissions (code) ON DELETE CASCADE,
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_code, permission_code)
);

-- ADMIN: todos los permisos. SUPERVISOR y VIEWER según la matriz de la plataforma.
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'ADMIN', code FROM permissions;

INSERT INTO role_permissions (role_code, permission_code) VALUES
  ('SUPERVISOR', 'auth:read'),
  ('SUPERVISOR', 'workers:read'),
  ('SUPERVISOR', 'attendance:read'),
  ('SUPERVISOR', 'attendance:write'),
  ('SUPERVISOR', 'absences:read'),
  ('SUPERVISOR', 'absences:write'),
  ('SUPERVISOR', 'absences:approve'),
  ('SUPERVISOR', 'calendar:read'),
  ('SUPERVISOR', 'imports:read'),
  ('SUPERVISOR', 'ai:read'),
  ('SUPERVISOR', 'ai:run'),
  ('SUPERVISOR', 'reports:read'),
  ('SUPERVISOR', 'reports:export'),
  ('VIEWER', 'auth:read'),
  ('VIEWER', 'workers:read'),
  ('VIEWER', 'attendance:read'),
  ('VIEWER', 'absences:read'),
  ('VIEWER', 'calendar:read'),
  ('VIEWER', 'imports:read'),
  ('VIEWER', 'ai:read'),
  ('VIEWER', 'reports:read');

-- ---------------------------------------------------------------------------
-- Usuarios
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                  UUID PRIMARY KEY,
  username            TEXT NOT NULL UNIQUE CHECK (username = lower(username) AND length(username) BETWEEN 3 AND 60),
  email               TEXT NOT NULL UNIQUE,
  full_name           TEXT NOT NULL CHECK (length(btrim(full_name)) BETWEEN 3 AND 120),
  password_hash       TEXT NOT NULL,
  role_code           TEXT NOT NULL REFERENCES roles (code),
  worker_id           UUID,
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts     INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until        TIMESTAMPTZ,
  last_login_at       TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          UUID,
  updated_by          UUID,
  CONSTRAINT users_email_format CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

CREATE INDEX idx_users_role ON users (role_code);
CREATE INDEX idx_users_active ON users (active) WHERE active;
CREATE INDEX idx_users_worker ON users (worker_id) WHERE worker_id IS NOT NULL;

CREATE TABLE user_departments (
  user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  department_id UUID NOT NULL,
  PRIMARY KEY (user_id, department_id)
);

CREATE INDEX idx_user_departments_department ON user_departments (department_id);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent  TEXT
);

CREATE INDEX idx_refresh_tokens_user ON refresh_tokens (user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_tokens_expiry ON refresh_tokens (expires_at);

CREATE TABLE login_attempts (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username   TEXT NOT NULL,
  success    BOOLEAN NOT NULL,
  ip         TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_login_attempts_username ON login_attempts (username, created_at DESC);

-- ---------------------------------------------------------------------------
-- Auditoría automática (outbox) y protección de registros
-- ---------------------------------------------------------------------------
CREATE TABLE audit_outbox (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name   TEXT NOT NULL,
  operation    TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
  record_id    TEXT,
  before_data  JSONB,
  after_data   JSONB,
  changed_by   TEXT,
  changed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_at TIMESTAMPTZ
);

CREATE INDEX idx_audit_outbox_pending ON audit_outbox (changed_at) WHERE dispatched_at IS NULL;

CREATE OR REPLACE FUNCTION fn_audit_row() RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_before JSONB;
  v_after  JSONB;
  v_id     TEXT;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN v_before := to_jsonb(OLD); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN v_after := to_jsonb(NEW); END IF;
  v_id := COALESCE(v_after ->> TG_ARGV[0], v_before ->> TG_ARGV[0]);
  INSERT INTO audit_outbox (table_name, operation, record_id, before_data, after_data, changed_by)
  VALUES (TG_TABLE_NAME, TG_OP, v_id, v_before, v_after, NULLIF(current_setting('app.user_id', true), ''));
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_users_audit
  AFTER INSERT OR UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row('id');

CREATE TRIGGER trg_role_permissions_audit
  AFTER INSERT OR UPDATE OR DELETE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION fn_audit_row('role_code');

CREATE OR REPLACE FUNCTION fn_set_updated_at() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();

-- Impide quedarse sin ningún administrador activo.
CREATE OR REPLACE FUNCTION fn_protect_last_admin() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role_code = 'ADMIN' AND OLD.active
     AND (TG_OP = 'DELETE' OR NEW.role_code <> 'ADMIN' OR NOT NEW.active) THEN
    IF (SELECT count(*) FROM users WHERE role_code = 'ADMIN' AND active) <= 1 THEN
      RAISE EXCEPTION 'No se puede desactivar, eliminar o cambiar de perfil al último administrador activo'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_users_protect_admin
  BEFORE UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_protect_last_admin();

-- ---------------------------------------------------------------------------
-- Funciones y procedimientos almacenados
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_user_create(
  p_id            UUID,
  p_username      TEXT,
  p_email         TEXT,
  p_full_name     TEXT,
  p_password_hash TEXT,
  p_role_code     TEXT,
  p_worker_id     UUID DEFAULT NULL,
  p_department_ids UUID[] DEFAULT '{}',
  p_created_by    UUID DEFAULT NULL
) RETURNS users
LANGUAGE plpgsql AS $$
DECLARE
  v_user users;
  v_department UUID;
BEGIN
  IF p_role_code NOT IN ('ADMIN', 'SUPERVISOR', 'VIEWER') THEN
    RAISE EXCEPTION 'Perfil inválido: %', p_role_code USING ERRCODE = '23514';
  END IF;
  IF length(btrim(p_password_hash)) < 20 THEN
    RAISE EXCEPTION 'Hash de contraseña inválido' USING ERRCODE = '23514';
  END IF;

  INSERT INTO users (id, username, email, full_name, password_hash, role_code, worker_id, created_by, updated_by)
  VALUES (p_id, lower(btrim(p_username)), lower(btrim(p_email)), btrim(p_full_name), p_password_hash,
          p_role_code, p_worker_id, p_created_by, p_created_by)
  RETURNING * INTO v_user;

  FOREACH v_department IN ARRAY COALESCE(p_department_ids, '{}') LOOP
    INSERT INTO user_departments (user_id, department_id) VALUES (p_id, v_department);
  END LOOP;

  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION sp_user_update(
  p_id             UUID,
  p_email          TEXT,
  p_full_name      TEXT,
  p_role_code      TEXT,
  p_active         BOOLEAN,
  p_department_ids UUID[],
  p_updated_by     UUID
) RETURNS users
LANGUAGE plpgsql AS $$
DECLARE
  v_user users;
BEGIN
  UPDATE users
     SET email = lower(btrim(p_email)),
         full_name = btrim(p_full_name),
         role_code = p_role_code,
         active = p_active,
         updated_by = p_updated_by
   WHERE id = p_id
  RETURNING * INTO v_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuario % no encontrado', p_id USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM user_departments WHERE user_id = p_id;
  INSERT INTO user_departments (user_id, department_id)
  SELECT p_id, department_id FROM unnest(COALESCE(p_department_ids, '{}')) AS department_id;

  IF NOT p_active THEN
    UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = p_id AND revoked_at IS NULL;
  END IF;

  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION sp_user_deactivate(p_id UUID, p_updated_by UUID)
RETURNS users
LANGUAGE plpgsql AS $$
DECLARE
  v_user users;
BEGIN
  UPDATE users SET active = FALSE, updated_by = p_updated_by WHERE id = p_id RETURNING * INTO v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuario % no encontrado', p_id USING ERRCODE = 'P0002';
  END IF;
  UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = p_id AND revoked_at IS NULL;
  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION sp_user_register_login(
  p_user_id   UUID,
  p_username  TEXT,
  p_success   BOOLEAN,
  p_ip        TEXT DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL
) RETURNS users
LANGUAGE plpgsql AS $$
DECLARE
  v_user users;
BEGIN
  INSERT INTO login_attempts (username, success, ip, user_agent)
  VALUES (p_username, p_success, p_ip, p_user_agent);

  IF p_success THEN
    UPDATE users
       SET failed_attempts = 0, locked_until = NULL, last_login_at = now()
     WHERE id = p_user_id
    RETURNING * INTO v_user;
  ELSE
    UPDATE users
       SET failed_attempts = failed_attempts + 1,
           locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + INTERVAL '15 minutes' ELSE locked_until END
     WHERE id = p_user_id
    RETURNING * INTO v_user;
  END IF;
  RETURN v_user;
END;
$$;

-- ---------------------------------------------------------------------------
-- Vistas
-- ---------------------------------------------------------------------------
CREATE VIEW v_users_full AS
SELECT u.id,
       u.username,
       u.email,
       u.full_name,
       u.role_code,
       r.name AS role_name,
       u.worker_id,
       u.active,
       u.must_change_password,
       u.last_login_at,
       u.created_at,
       u.updated_at,
       COALESCE(array_agg(ud.department_id ORDER BY ud.department_id)
                FILTER (WHERE ud.department_id IS NOT NULL), '{}') AS department_ids
  FROM users u
  JOIN roles r ON r.code = u.role_code
  LEFT JOIN user_departments ud ON ud.user_id = u.id
 GROUP BY u.id, r.name;

CREATE VIEW v_role_permissions AS
SELECT r.code AS role_code, r.name AS role_name,
       COALESCE(array_agg(rp.permission_code ORDER BY rp.permission_code)
                FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions
  FROM roles r
  LEFT JOIN role_permissions rp ON rp.role_code = r.code
 GROUP BY r.code, r.name;

CREATE VIEW v_audit_pending AS
SELECT id, table_name, operation, record_id, before_data, after_data, changed_by, changed_at
  FROM audit_outbox
 WHERE dispatched_at IS NULL
 ORDER BY id;

CREATE OR REPLACE FUNCTION sp_audit_mark_dispatched(p_ids BIGINT[])
RETURNS INTEGER
LANGUAGE sql AS $$
  WITH updated AS (
    UPDATE audit_outbox SET dispatched_at = now()
     WHERE id = ANY(p_ids) AND dispatched_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::INTEGER FROM updated;
$$;
