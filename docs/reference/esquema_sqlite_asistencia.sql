-- ============================================================
-- SISTEMA INTEGRAL DE CONTROL DE ASISTENCIA E INASISTENCIA
-- SQLite 3 | Esquema inicial completo | UTF-8
-- Ejecutar sobre una base nueva. Activar PRAGMA foreign_keys=ON
-- SQLite no soporta Stored Procedures nativos: usar triggers,
-- vistas, transacciones y servicios del backend (ver README al final).
-- ============================================================

-- Las PRAGMAs de conexión (foreign_keys, synchronous, busy_timeout) las aplica
-- el bootstrap de la aplicación antes de ejecutar este esquema.

-- ------------------------------------------------------------
-- 1. SEGURIDAD, USUARIOS, ROLES Y PERMISOS (RBAC)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
    role_id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS permissions (
    permission_id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    module TEXT NOT NULL,
    action TEXT NOT NULL,
    description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
    role_id INTEGER NOT NULL REFERENCES roles(role_id) ON DELETE RESTRICT,
    permission_id INTEGER NOT NULL REFERENCES permissions(permission_id) ON DELETE RESTRICT,
    allowed INTEGER NOT NULL DEFAULT 1 CHECK (allowed IN (0,1)),
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    email TEXT COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role_id INTEGER NOT NULL REFERENCES roles(role_id) ON DELETE RESTRICT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS user_scope (
    user_scope_id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    department_id INTEGER REFERENCES departments(department_id) ON DELETE CASCADE,
    area_id INTEGER REFERENCES areas(area_id) ON DELETE CASCADE,
    supervisor_worker_id INTEGER REFERENCES workers(worker_id) ON DELETE SET NULL,
    UNIQUE(user_id, department_id, area_id, supervisor_worker_id)
);

CREATE TABLE IF NOT EXISTS login_sessions (
    session_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    ip_address TEXT,
    user_agent TEXT
);

-- ------------------------------------------------------------
-- 2. ESTRUCTURA ORGANIZACIONAL Y CATÁLOGOS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS departments (
    department_id INTEGER PRIMARY KEY,
    code TEXT UNIQUE,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS areas (
    area_id INTEGER PRIMARY KEY,
    department_id INTEGER NOT NULL REFERENCES departments(department_id) ON DELETE RESTRICT,
    code TEXT,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    UNIQUE(department_id, name)
);

CREATE TABLE IF NOT EXISTS positions (
    position_id INTEGER PRIMARY KEY,
    code TEXT UNIQUE,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS employment_types (
    employment_type_id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS work_statuses (
    work_status_id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS shifts (
    shift_id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    crosses_midnight INTEGER NOT NULL DEFAULT 0 CHECK (crosses_midnight IN (0,1)),
    break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
    tolerance_minutes INTEGER NOT NULL DEFAULT 0 CHECK (tolerance_minutes >= 0),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    CHECK (length(start_time)=5 AND start_time GLOB '[0-2][0-9]:[0-5][0-9]'
           AND CAST(substr(start_time,1,2) AS INTEGER) BETWEEN 0 AND 23),
    CHECK (length(end_time)=5 AND end_time GLOB '[0-2][0-9]:[0-5][0-9]'
           AND CAST(substr(end_time,1,2) AS INTEGER) BETWEEN 0 AND 23)
);

CREATE TABLE IF NOT EXISTS schedules (
    schedule_id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    weekly_hours REAL CHECK (weekly_hours IS NULL OR weekly_hours >= 0),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS schedule_days (
    schedule_day_id INTEGER PRIMARY KEY,
    schedule_id INTEGER NOT NULL REFERENCES schedules(schedule_id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    shift_id INTEGER REFERENCES shifts(shift_id) ON DELETE RESTRICT,
    is_working_day INTEGER NOT NULL DEFAULT 1 CHECK (is_working_day IN (0,1)),
    UNIQUE(schedule_id, weekday)
);

-- ------------------------------------------------------------
-- 3. TRABAJADORES E HISTORIAL LABORAL
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workers (
    worker_id INTEGER PRIMARY KEY,
    rut TEXT NOT NULL UNIQUE COLLATE NOCASE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    second_last_name TEXT,
    department_id INTEGER REFERENCES departments(department_id) ON DELETE RESTRICT,
    area_id INTEGER REFERENCES areas(area_id) ON DELETE RESTRICT,
    position_id INTEGER REFERENCES positions(position_id) ON DELETE RESTRICT,
    employment_type_id INTEGER REFERENCES employment_types(employment_type_id) ON DELETE RESTRICT,
    work_status_id INTEGER REFERENCES work_statuses(work_status_id) ON DELETE RESTRICT,
    schedule_id INTEGER REFERENCES schedules(schedule_id) ON DELETE RESTRICT,
    default_shift_id INTEGER REFERENCES shifts(shift_id) ON DELETE RESTRICT,
    supervisor_worker_id INTEGER REFERENCES workers(worker_id) ON DELETE RESTRICT,
    hire_date TEXT NOT NULL,
    termination_date TEXT,
    email TEXT,
    phone TEXT,
    photo TEXT,
    external_code TEXT,
    notes TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    updated_at TEXT,
    updated_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    CHECK (termination_date IS NULL OR termination_date >= hire_date)
);

CREATE TABLE IF NOT EXISTS worker_assignments (
    assignment_id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES workers(worker_id) ON DELETE RESTRICT,
    department_id INTEGER REFERENCES departments(department_id) ON DELETE RESTRICT,
    area_id INTEGER REFERENCES areas(area_id) ON DELETE RESTRICT,
    position_id INTEGER REFERENCES positions(position_id) ON DELETE RESTRICT,
    schedule_id INTEGER REFERENCES schedules(schedule_id) ON DELETE RESTRICT,
    shift_id INTEGER REFERENCES shifts(shift_id) ON DELETE RESTRICT,
    supervisor_worker_id INTEGER REFERENCES workers(worker_id) ON DELETE RESTRICT,
    valid_from TEXT NOT NULL,
    valid_to TEXT,
    reason TEXT,
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

-- ------------------------------------------------------------
-- 4. CATÁLOGO OFICIAL DE ESTADOS DE ASISTENCIA
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_statuses (
    status_code TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    counts_as_attendance INTEGER NOT NULL CHECK (counts_as_attendance IN (0,1)),
    counts_as_absence INTEGER NOT NULL CHECK (counts_as_absence IN (0,1)),
    is_scheduled_workday INTEGER NOT NULL CHECK (is_scheduled_workday IN (0,1)),
    color_hex TEXT NOT NULL,
    sort_order INTEGER NOT NULL UNIQUE,
    description TEXT
);

INSERT OR IGNORE INTO attendance_statuses
(status_code,name,counts_as_attendance,counts_as_absence,is_scheduled_workday,color_hex,sort_order,description)
VALUES
('P','Presente',1,0,1,'#16A34A',1,'Jornada trabajada'),
('AC','Ausente con aviso',0,1,1,'#2563EB',2,'Ausencia informada; no implica aprobación automática'),
('AS','Ausente sin aviso',0,1,1,'#DC2626',3,'Ausencia sin aviso'),
('AT','Atraso',1,0,1,'#F97316',4,'Asistencia con minutos de atraso'),
('PE','Permiso',0,0,1,'#7C3AED',5,'Permiso autorizado o pendiente según registro'),
('LIC','Licencia',0,0,1,'#64748B',6,'Licencia; documentos sensibles con acceso restringido'),
('LB','Libre',0,0,0,'#9CA3AF',7,'Día no programado'),
('FE','Feriado',0,0,0,'#86EFAC',8,'Feriado'),
('Vac','Vacaciones',0,0,0,'#38BDF8',9,'Vacaciones registradas');

-- ------------------------------------------------------------
-- 5. ASISTENCIA, EVENTOS Y JUSTIFICACIONES
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance (
    attendance_id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES workers(worker_id) ON DELETE RESTRICT,
    attendance_date TEXT NOT NULL,
    status_code TEXT NOT NULL REFERENCES attendance_statuses(status_code) ON DELETE RESTRICT,
    scheduled_start TEXT,
    scheduled_end TEXT,
    actual_start TEXT,
    actual_end TEXT,
    late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
    worked_minutes INTEGER NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
    observation TEXT,
    justification TEXT,
    justification_status TEXT,
    justified_by TEXT,
    source TEXT NOT NULL DEFAULT 'MANUAL',
    import_batch_id INTEGER REFERENCES import_batches(import_batch_id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    updated_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT,
    UNIQUE(worker_id, attendance_date),
    CHECK (length(attendance_date)=10),
    CHECK (actual_end IS NULL OR actual_start IS NULL OR actual_end >= actual_start)
);

CREATE TABLE IF NOT EXISTS attendance_events (
    event_id INTEGER PRIMARY KEY,
    attendance_id INTEGER NOT NULL REFERENCES attendance(attendance_id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN ('ENTRADA','SALIDA','INICIO_COLACION','FIN_COLACION','OTRO')),
    event_at TEXT NOT NULL,
    note TEXT,
    recorded_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS absence_cases (
    absence_id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES workers(worker_id) ON DELETE RESTRICT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status_code TEXT NOT NULL REFERENCES attendance_statuses(status_code) ON DELETE RESTRICT,
    reason_code TEXT,
    explanation TEXT,
    notice_at TEXT,
    notice_received_by TEXT,
    approval_status TEXT NOT NULL DEFAULT 'PENDIENTE'
        CHECK (approval_status IN ('PENDIENTE','APROBADA','RECHAZADA','ANULADA')),
    reviewed_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    reviewed_at TEXT,
    reviewer_comment TEXT,
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK (end_date >= start_date),
    CHECK (status_code IN ('AC','AS','PE','LIC','Vac'))
);

CREATE TABLE IF NOT EXISTS absence_reasons (
    reason_code TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS leave_balances (
    leave_balance_id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES workers(worker_id) ON DELETE RESTRICT,
    year INTEGER NOT NULL,
    entitlement_days REAL NOT NULL DEFAULT 0 CHECK (entitlement_days >= 0),
    carried_days REAL NOT NULL DEFAULT 0 CHECK (carried_days >= 0),
    used_days REAL NOT NULL DEFAULT 0 CHECK (used_days >= 0),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(worker_id, year)
);

CREATE TABLE IF NOT EXISTS holidays (
    holiday_id INTEGER PRIMARY KEY,
    holiday_date TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    region TEXT,
    is_mandatory INTEGER NOT NULL DEFAULT 0 CHECK (is_mandatory IN (0,1)),
    notes TEXT
);

-- ------------------------------------------------------------
-- 6. DOCUMENTOS ADJUNTOS CON METADATOS
-- No almacenar contenido médico abierto ni exponerlo en logs.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attachments (
    attachment_id INTEGER PRIMARY KEY,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('ABSENCE','IMPORT','WORKER','OTHER')),
    entity_id INTEGER NOT NULL,
    original_filename TEXT NOT NULL,
    storage_key TEXT NOT NULL UNIQUE,
    mime_type TEXT,
    file_size INTEGER CHECK (file_size IS NULL OR file_size >= 0),
    sha256 TEXT,
    is_sensitive INTEGER NOT NULL DEFAULT 0 CHECK (is_sensitive IN (0,1)),
    uploaded_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ------------------------------------------------------------
-- 7. CALENDARIO / CARTA GANTT
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS calendar_entries (
    calendar_entry_id INTEGER PRIMARY KEY,
    worker_id INTEGER NOT NULL REFERENCES workers(worker_id) ON DELETE RESTRICT,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status_code TEXT NOT NULL REFERENCES attendance_statuses(status_code) ON DELETE RESTRICT,
    title TEXT,
    description TEXT,
    source_type TEXT NOT NULL DEFAULT 'MANUAL'
        CHECK (source_type IN ('MANUAL','ATTENDANCE','ABSENCE','HOLIDAY','IMPORT')),
    source_id INTEGER,
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT,
    CHECK (end_date >= start_date)
);

-- ------------------------------------------------------------
-- 8. IMPORTADOR INTELIGENTE IA: SESIONES, FUENTES, FILAS,
--    MAPEO, CONFLICTOS, DECISIONES Y EJECUCIÓN
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS import_batches (
    import_batch_id INTEGER PRIMARY KEY,
    batch_name TEXT NOT NULL,
    source_mode TEXT NOT NULL CHECK (source_mode IN ('FILE','PASTED_TEXT','MIXED')),
    status TEXT NOT NULL DEFAULT 'RECEIVED'
        CHECK (status IN ('RECEIVED','ANALYZING','REVIEW','READY','COMMITTED','FAILED','CANCELLED')),
    pasted_content TEXT,
    ai_provider TEXT,
    ai_model TEXT,
    ai_summary TEXT,
    analysis_json TEXT,
    total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
    valid_rows INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows >= 0),
    conflict_rows INTEGER NOT NULL DEFAULT 0 CHECK (conflict_rows >= 0),
    rejected_rows INTEGER NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    committed_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    analyzed_at TEXT,
    committed_at TEXT,
    inserted_rows INTEGER NOT NULL DEFAULT 0 CHECK (inserted_rows >= 0),
    updated_rows INTEGER NOT NULL DEFAULT 0 CHECK (updated_rows >= 0),
    ignored_rows INTEGER NOT NULL DEFAULT 0 CHECK (ignored_rows >= 0),
    error_message TEXT
);

CREATE TABLE IF NOT EXISTS import_sources (
    import_source_id INTEGER PRIMARY KEY,
    import_batch_id INTEGER NOT NULL REFERENCES import_batches(import_batch_id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('XLSX','XLS','CSV','PDF','TXT','JSON','PASTED_TEXT','OTHER')),
    source_name TEXT NOT NULL,
    content_hash TEXT,
    row_count INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS import_mapping_templates (
    mapping_template_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    source_format TEXT,
    mapping_json TEXT NOT NULL,
    created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);

CREATE TABLE IF NOT EXISTS import_rows (
    import_row_id INTEGER PRIMARY KEY,
    import_batch_id INTEGER NOT NULL REFERENCES import_batches(import_batch_id) ON DELETE CASCADE,
    import_source_id INTEGER REFERENCES import_sources(import_source_id) ON DELETE SET NULL,
    source_row_number INTEGER,
    raw_data_json TEXT NOT NULL,
    normalized_data_json TEXT,
    worker_rut TEXT,
    worker_name TEXT,
    attendance_date TEXT,
    imported_status_code TEXT REFERENCES attendance_statuses(status_code) ON DELETE RESTRICT,
    validation_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (validation_status IN ('PENDING','VALID','WARNING','ERROR','CONFLICT')),
    validation_message TEXT,
    decision TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (decision IN ('PENDING','ACCEPT_IMPORTED','KEEP_EXISTING','EDITED','MERGE','IGNORE','EXCLUDE','REVIEW')),
    proposed_data_json TEXT,
    applied_record_id INTEGER REFERENCES attendance(attendance_id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(import_batch_id, import_source_id, source_row_number)
);

CREATE TABLE IF NOT EXISTS import_conflicts (
    conflict_id INTEGER PRIMARY KEY,
    import_row_id INTEGER NOT NULL REFERENCES import_rows(import_row_id) ON DELETE CASCADE,
    conflict_type TEXT NOT NULL,
    field_name TEXT,
    existing_value TEXT,
    imported_value TEXT,
    ai_recommendation TEXT,
    severity TEXT NOT NULL DEFAULT 'WARNING'
        CHECK (severity IN ('INFO','WARNING','ERROR','CRITICAL')),
    resolution_status TEXT NOT NULL DEFAULT 'OPEN'
        CHECK (resolution_status IN ('OPEN','RESOLVED','IGNORED')),
    resolved_value TEXT,
    resolved_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    resolved_at TEXT,
    resolution_note TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS import_decision_log (
    decision_log_id INTEGER PRIMARY KEY,
    import_row_id INTEGER NOT NULL REFERENCES import_rows(import_row_id) ON DELETE CASCADE,
    previous_decision TEXT,
    new_decision TEXT NOT NULL,
    previous_data_json TEXT,
    new_data_json TEXT,
    decision_note TEXT,
    decided_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    decided_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS ai_analysis_logs (
    ai_log_id INTEGER PRIMARY KEY,
    import_batch_id INTEGER REFERENCES import_batches(import_batch_id) ON DELETE SET NULL,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    operation TEXT NOT NULL,
    input_summary TEXT,
    output_summary TEXT,
    model_name TEXT,
    status TEXT NOT NULL CHECK (status IN ('SUCCESS','ERROR','CANCELLED')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ------------------------------------------------------------
-- 9. AUDITORÍA GENERAL
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
    audit_id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    username_snapshot TEXT,
    role_snapshot TEXT,
    module TEXT,
    action TEXT NOT NULL,
    entity_table TEXT NOT NULL,
    entity_id TEXT,
    old_values_json TEXT,
    new_values_json TEXT,
    reason TEXT,
    result TEXT NOT NULL DEFAULT 'SUCCESS'
        CHECK (result IN ('SUCCESS','FAILED','DENIED')),
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS system_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    description TEXT,
    updated_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS application_errors (
    error_id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
    module TEXT,
    error_code TEXT,
    message TEXT NOT NULL,
    stack_trace TEXT,
    context_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ------------------------------------------------------------
-- 10. ÍNDICES DE RENDIMIENTO
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_workers_department ON workers(department_id, area_id, is_active);
CREATE INDEX IF NOT EXISTS ix_workers_supervisor ON workers(supervisor_worker_id);
CREATE INDEX IF NOT EXISTS ix_attendance_date ON attendance(attendance_date);
CREATE INDEX IF NOT EXISTS ix_attendance_worker_date ON attendance(worker_id, attendance_date);
CREATE INDEX IF NOT EXISTS ix_attendance_status_date ON attendance(status_code, attendance_date);
CREATE INDEX IF NOT EXISTS ix_absence_worker_period ON absence_cases(worker_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS ix_absence_approval ON absence_cases(approval_status, start_date);
CREATE INDEX IF NOT EXISTS ix_calendar_period ON calendar_entries(start_date, end_date);
CREATE INDEX IF NOT EXISTS ix_calendar_worker ON calendar_entries(worker_id, start_date);
CREATE INDEX IF NOT EXISTS ix_import_batch_status ON import_batches(status, created_at);
CREATE INDEX IF NOT EXISTS ix_import_rows_batch ON import_rows(import_batch_id, validation_status, decision);
CREATE INDEX IF NOT EXISTS ix_import_rows_rut_date ON import_rows(worker_rut, attendance_date);
CREATE UNIQUE INDEX IF NOT EXISTS ux_import_rows_source_row
    ON import_rows(import_batch_id, ifnull(import_source_id, 0), source_row_number);
CREATE INDEX IF NOT EXISTS ix_conflicts_status ON import_conflicts(resolution_status, severity);
CREATE INDEX IF NOT EXISTS ix_audit_entity ON audit_log(entity_table, entity_id, created_at);
CREATE INDEX IF NOT EXISTS ix_audit_user_date ON audit_log(user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sessions_user_expiry ON login_sessions(user_id, expires_at);

-- ------------------------------------------------------------
-- 11. VISTAS (EQUIVALENTES A CONSULTAS/SP DE LECTURA)
-- ------------------------------------------------------------
CREATE VIEW IF NOT EXISTS v_worker_directory AS
SELECT w.worker_id, w.rut, w.first_name, w.last_name, w.second_last_name,
       trim(w.first_name || ' ' || w.last_name || ' ' || coalesce(w.second_last_name,'')) AS full_name,
       d.name AS department, a.name AS area, p.name AS position,
       s.name AS schedule, sh.name AS default_shift, w.hire_date,
       ws.name AS employment_status, w.is_active
FROM workers w
LEFT JOIN departments d ON d.department_id=w.department_id
LEFT JOIN areas a ON a.area_id=w.area_id
LEFT JOIN positions p ON p.position_id=w.position_id
LEFT JOIN schedules s ON s.schedule_id=w.schedule_id
LEFT JOIN shifts sh ON sh.shift_id=w.default_shift_id
LEFT JOIN work_statuses ws ON ws.work_status_id=w.work_status_id;

CREATE VIEW IF NOT EXISTS v_daily_attendance AS
SELECT a.attendance_date, a.worker_id, w.rut,
       trim(w.first_name || ' ' || w.last_name || ' ' || coalesce(w.second_last_name,'')) AS worker_name,
       d.name AS department, ar.name AS area, a.status_code, st.name AS status_name,
       st.counts_as_attendance, st.counts_as_absence, st.is_scheduled_workday,
       a.scheduled_start, a.scheduled_end, a.actual_start, a.actual_end,
       a.late_minutes, a.worked_minutes, a.observation
FROM attendance a
JOIN workers w ON w.worker_id=a.worker_id
LEFT JOIN departments d ON d.department_id=w.department_id
LEFT JOIN areas ar ON ar.area_id=w.area_id
JOIN attendance_statuses st ON st.status_code=a.status_code;

CREATE VIEW IF NOT EXISTS v_attendance_daily_summary AS
SELECT attendance_date,
       COUNT(*) AS recorded_workers,
       SUM(CASE WHEN status_code='P' THEN 1 ELSE 0 END) AS present_count,
       SUM(CASE WHEN status_code='AT' THEN 1 ELSE 0 END) AS late_count,
       SUM(CASE WHEN status_code='AC' THEN 1 ELSE 0 END) AS absent_with_notice,
       SUM(CASE WHEN status_code='AS' THEN 1 ELSE 0 END) AS absent_without_notice,
       SUM(CASE WHEN status_code='PE' THEN 1 ELSE 0 END) AS permission_count,
       SUM(CASE WHEN status_code='LIC' THEN 1 ELSE 0 END) AS license_count,
       SUM(CASE WHEN status_code='LB' THEN 1 ELSE 0 END) AS day_off_count,
       SUM(CASE WHEN status_code='FE' THEN 1 ELSE 0 END) AS holiday_count,
       SUM(CASE WHEN status_code='Vac' THEN 1 ELSE 0 END) AS vacation_count,
       SUM(late_minutes) AS total_late_minutes
FROM attendance
GROUP BY attendance_date;

CREATE VIEW IF NOT EXISTS v_department_attendance AS
SELECT a.attendance_date, d.department_id, d.name AS department,
       COUNT(*) AS records,
       SUM(CASE WHEN a.status_code IN ('P','AT') THEN 1 ELSE 0 END) AS attendance_count,
       SUM(CASE WHEN a.status_code IN ('AC','AS') THEN 1 ELSE 0 END) AS absence_count,
       SUM(CASE WHEN a.status_code='AT' THEN 1 ELSE 0 END) AS late_count
FROM attendance a
JOIN workers w ON w.worker_id=a.worker_id
LEFT JOIN departments d ON d.department_id=w.department_id
GROUP BY a.attendance_date, d.department_id, d.name;

CREATE VIEW IF NOT EXISTS v_import_review_queue AS
SELECT b.import_batch_id, b.batch_name, r.import_row_id, r.source_row_number,
       r.worker_rut, r.worker_name, r.attendance_date, r.imported_status_code,
       r.validation_status, r.validation_message, r.decision,
       COUNT(c.conflict_id) AS open_conflicts
FROM import_batches b
JOIN import_rows r ON r.import_batch_id=b.import_batch_id
LEFT JOIN import_conflicts c ON c.import_row_id=r.import_row_id AND c.resolution_status='OPEN'
GROUP BY b.import_batch_id, r.import_row_id;

CREATE VIEW IF NOT EXISTS v_gantt_calendar AS
SELECT ce.calendar_entry_id, ce.worker_id, w.rut,
       trim(w.first_name || ' ' || w.last_name || ' ' || coalesce(w.second_last_name,'')) AS worker_name,
       d.name AS department, ar.name AS area, ce.start_date, ce.end_date,
       ce.status_code, st.name AS status_name, st.color_hex,
       ce.title, ce.description, ce.source_type, ce.source_id
FROM calendar_entries ce
JOIN workers w ON w.worker_id=ce.worker_id
LEFT JOIN departments d ON d.department_id=w.department_id
LEFT JOIN areas ar ON ar.area_id=w.area_id
JOIN attendance_statuses st ON st.status_code=ce.status_code;

-- ------------------------------------------------------------
-- 12. TRIGGERS DE VALIDACIÓN E INTEGRIDAD
-- ------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS trg_worker_area_department_insert
BEFORE INSERT ON workers
WHEN NEW.area_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM areas a WHERE a.area_id=NEW.area_id AND a.department_id=NEW.department_id)
BEGIN
    SELECT RAISE(ABORT, 'El área no pertenece al departamento indicado');
END;

CREATE TRIGGER IF NOT EXISTS trg_worker_area_department_update
BEFORE UPDATE OF area_id, department_id ON workers
WHEN NEW.area_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM areas a WHERE a.area_id=NEW.area_id AND a.department_id=NEW.department_id)
BEGIN
    SELECT RAISE(ABORT, 'El área no pertenece al departamento indicado');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_worker_active_insert
BEFORE INSERT ON attendance
WHEN NEW.source = 'MANUAL'
 AND NOT EXISTS (SELECT 1 FROM workers w WHERE w.worker_id=NEW.worker_id AND w.is_active=1)
BEGIN
    SELECT RAISE(ABORT, 'No se puede registrar asistencia manual para un trabajador inactivo o inexistente');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_date_format_insert
BEFORE INSERT ON attendance
WHEN date(NEW.attendance_date) IS NULL OR date(NEW.attendance_date) <> NEW.attendance_date
BEGIN
    SELECT RAISE(ABORT, 'Fecha de asistencia inválida; formato requerido YYYY-MM-DD');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_date_format_update
BEFORE UPDATE OF attendance_date ON attendance
WHEN date(NEW.attendance_date) IS NULL OR date(NEW.attendance_date) <> NEW.attendance_date
BEGIN
    SELECT RAISE(ABORT, 'Fecha de asistencia inválida; formato requerido YYYY-MM-DD');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_late_consistency_insert
BEFORE INSERT ON attendance
WHEN NEW.status_code <> 'AT' AND NEW.late_minutes <> 0
BEGIN
    SELECT RAISE(ABORT, 'Solo el estado AT puede registrar minutos de atraso');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_late_consistency_update
BEFORE UPDATE OF status_code, late_minutes ON attendance
WHEN NEW.status_code <> 'AT' AND NEW.late_minutes <> 0
BEGIN
    SELECT RAISE(ABORT, 'Solo el estado AT puede registrar minutos de atraso');
END;

CREATE TRIGGER IF NOT EXISTS trg_absence_date_insert
BEFORE INSERT ON absence_cases
WHEN date(NEW.start_date) IS NULL OR date(NEW.end_date) IS NULL
  OR date(NEW.start_date) <> NEW.start_date OR date(NEW.end_date) <> NEW.end_date
BEGIN
    SELECT RAISE(ABORT, 'Rango de fechas inválido en inasistencia');
END;

CREATE TRIGGER IF NOT EXISTS trg_absence_no_overlap_insert
BEFORE INSERT ON absence_cases
WHEN NEW.approval_status <> 'ANULADA'
 AND EXISTS (
    SELECT 1 FROM absence_cases x
    WHERE x.worker_id=NEW.worker_id
      AND x.approval_status <> 'ANULADA'
      AND NEW.start_date <= x.end_date AND NEW.end_date >= x.start_date
)
BEGIN
    SELECT RAISE(ABORT, 'Existe otra solicitud de ausencia que se superpone para este trabajador');
END;

CREATE TRIGGER IF NOT EXISTS trg_absence_no_overlap_update
BEFORE UPDATE OF worker_id, start_date, end_date, approval_status ON absence_cases
WHEN NEW.approval_status <> 'ANULADA'
 AND EXISTS (
    SELECT 1 FROM absence_cases x
    WHERE x.absence_id <> NEW.absence_id
      AND x.worker_id=NEW.worker_id
      AND x.approval_status <> 'ANULADA'
      AND NEW.start_date <= x.end_date AND NEW.end_date >= x.start_date
)
BEGIN
    SELECT RAISE(ABORT, 'Existe otra solicitud de ausencia que se superpone para este trabajador');
END;

CREATE TRIGGER IF NOT EXISTS trg_calendar_date_insert
BEFORE INSERT ON calendar_entries
WHEN date(NEW.start_date) IS NULL OR date(NEW.end_date) IS NULL
  OR date(NEW.start_date) <> NEW.start_date OR date(NEW.end_date) <> NEW.end_date
BEGIN
    SELECT RAISE(ABORT, 'Fechas inválidas en calendario');
END;

CREATE TRIGGER IF NOT EXISTS trg_import_no_commit_with_pending
BEFORE UPDATE OF status ON import_batches
WHEN NEW.status='COMMITTED'
 AND EXISTS (
    SELECT 1 FROM import_rows r
    WHERE r.import_batch_id=NEW.import_batch_id
      AND (r.decision='PENDING' OR r.validation_status='ERROR'
           OR EXISTS (SELECT 1 FROM import_conflicts c
                      WHERE c.import_row_id=r.import_row_id
                        AND c.resolution_status='OPEN'
                        AND c.severity IN ('ERROR','CRITICAL')))
 )
BEGIN
    SELECT RAISE(ABORT, 'Importación bloqueada: existen filas pendientes, errores o conflictos críticos abiertos');
END;

CREATE TRIGGER IF NOT EXISTS trg_import_decision_audit
AFTER UPDATE OF decision, proposed_data_json ON import_rows
WHEN OLD.decision <> NEW.decision OR coalesce(OLD.proposed_data_json,'') <> coalesce(NEW.proposed_data_json,'')
BEGIN
    INSERT INTO import_decision_log
    (import_row_id, previous_decision, new_decision, previous_data_json, new_data_json, decision_note)
    VALUES
    (NEW.import_row_id, OLD.decision, NEW.decision, OLD.proposed_data_json, NEW.proposed_data_json, 'Cambio de decisión registrado por trigger');
END;

-- ------------------------------------------------------------
-- 13. TRIGGERS DE AUDITORÍA AUTOMÁTICA
-- ------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS trg_workers_audit_insert
AFTER INSERT ON workers
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,new_values_json)
    VALUES('INSERT','workers',NEW.worker_id,
      json_object('rut',NEW.rut,'first_name',NEW.first_name,'last_name',NEW.last_name,
                  'department_id',NEW.department_id,'area_id',NEW.area_id,'is_active',NEW.is_active));
END;

CREATE TRIGGER IF NOT EXISTS trg_workers_audit_update
AFTER UPDATE ON workers
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,old_values_json,new_values_json)
    VALUES('UPDATE','workers',NEW.worker_id,
      json_object('rut',OLD.rut,'first_name',OLD.first_name,'last_name',OLD.last_name,
                  'department_id',OLD.department_id,'area_id',OLD.area_id,'is_active',OLD.is_active),
      json_object('rut',NEW.rut,'first_name',NEW.first_name,'last_name',NEW.last_name,
                  'department_id',NEW.department_id,'area_id',NEW.area_id,'is_active',NEW.is_active));
END;

CREATE TRIGGER IF NOT EXISTS trg_workers_no_hard_delete
BEFORE DELETE ON workers
WHEN EXISTS (SELECT 1 FROM attendance a WHERE a.worker_id=OLD.worker_id)
  OR EXISTS (SELECT 1 FROM absence_cases x WHERE x.worker_id=OLD.worker_id)
  OR EXISTS (SELECT 1 FROM calendar_entries c WHERE c.worker_id=OLD.worker_id)
BEGIN
    SELECT RAISE(ABORT, 'No se puede eliminar físicamente un trabajador con historial; desactívelo');
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_audit_insert
AFTER INSERT ON attendance
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,new_values_json)
    VALUES('INSERT','attendance',NEW.attendance_id,
      json_object('worker_id',NEW.worker_id,'attendance_date',NEW.attendance_date,
                  'status_code',NEW.status_code,'late_minutes',NEW.late_minutes,
                  'worked_minutes',NEW.worked_minutes,'source',NEW.source));
END;

CREATE TRIGGER IF NOT EXISTS trg_attendance_audit_update
AFTER UPDATE ON attendance
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,old_values_json,new_values_json)
    VALUES('UPDATE','attendance',NEW.attendance_id,
      json_object('worker_id',OLD.worker_id,'attendance_date',OLD.attendance_date,
                  'status_code',OLD.status_code,'late_minutes',OLD.late_minutes,
                  'worked_minutes',OLD.worked_minutes,'observation',OLD.observation),
      json_object('worker_id',NEW.worker_id,'attendance_date',NEW.attendance_date,
                  'status_code',NEW.status_code,'late_minutes',NEW.late_minutes,
                  'worked_minutes',NEW.worked_minutes,'observation',NEW.observation));
END;

CREATE TRIGGER IF NOT EXISTS trg_absence_audit_insert
AFTER INSERT ON absence_cases
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,new_values_json)
    VALUES('INSERT','absence_cases',NEW.absence_id,
      json_object('worker_id',NEW.worker_id,'start_date',NEW.start_date,'end_date',NEW.end_date,
                  'status_code',NEW.status_code,'approval_status',NEW.approval_status));
END;

CREATE TRIGGER IF NOT EXISTS trg_absence_audit_update
AFTER UPDATE ON absence_cases
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,old_values_json,new_values_json)
    VALUES('UPDATE','absence_cases',NEW.absence_id,
      json_object('approval_status',OLD.approval_status,'status_code',OLD.status_code,
                  'start_date',OLD.start_date,'end_date',OLD.end_date),
      json_object('approval_status',NEW.approval_status,'status_code',NEW.status_code,
                  'start_date',NEW.start_date,'end_date',NEW.end_date));
END;

CREATE TRIGGER IF NOT EXISTS trg_import_batch_audit
AFTER UPDATE OF status ON import_batches
WHEN OLD.status <> NEW.status
BEGIN
    INSERT INTO audit_log(action,entity_table,entity_id,old_values_json,new_values_json)
    VALUES('STATUS_CHANGE','import_batches',NEW.import_batch_id,
           json_object('status',OLD.status),json_object('status',NEW.status));
END;

-- ------------------------------------------------------------
-- 14. DATOS INICIALES
-- ------------------------------------------------------------
INSERT OR IGNORE INTO roles(role_id,code,name,description,is_system) VALUES
(1,'ADMIN','Administrador','Control total del sistema',1),
(2,'SUPERVISOR','Supervisor','Gestión limitada a su ámbito autorizado',1),
(3,'VIEWER','Visualizador','Acceso de solo lectura',1);

INSERT OR IGNORE INTO permissions(code,module,action,description) VALUES
('dashboard.read','dashboard','read','Consultar dashboard'),
('workers.read','workers','read','Consultar trabajadores'),
('workers.create','workers','create','Crear trabajadores'),
('workers.update','workers','update','Modificar trabajadores'),
('workers.deactivate','workers','deactivate','Desactivar trabajadores'),
('attendance.read','attendance','read','Consultar asistencia'),
('attendance.create','attendance','create','Registrar asistencia'),
('attendance.update','attendance','update','Modificar asistencia'),
('absence.review','absence','review','Revisar justificaciones'),
('gantt.read','gantt','read','Consultar calendario Gantt'),
('gantt.manage','gantt','manage','Administrar calendario'),
('imports.read','imports','read','Consultar importaciones'),
('imports.manage','imports','manage','Crear y procesar importaciones'),
('imports.commit','imports','commit','Confirmar importación'),
('reports.read','reports','read','Consultar reportes'),
('reports.export','reports','export','Exportar reportes'),
('users.manage','users','manage','Administrar usuarios'),
('settings.manage','settings','manage','Administrar configuración'),
('audit.read','audit','read','Consultar auditoría'),
('ai.analyze','ai','analyze','Ejecutar análisis IA');

-- Administrador: todos los permisos
INSERT OR IGNORE INTO role_permissions(role_id,permission_id,allowed)
SELECT 1, permission_id, 1 FROM permissions;

-- Supervisor: operación, lectura y análisis (alcance limitado en backend)
INSERT OR IGNORE INTO role_permissions(role_id,permission_id,allowed)
SELECT 2, permission_id, 1 FROM permissions
WHERE code IN ('dashboard.read','workers.read','workers.update','attendance.read',
'attendance.create','attendance.update','absence.review','gantt.read','gantt.manage',
'imports.read','imports.manage','reports.read','reports.export','ai.analyze');

-- Visualizador: solo lectura
INSERT OR IGNORE INTO role_permissions(role_id,permission_id,allowed)
SELECT 3, permission_id, 1 FROM permissions
WHERE code IN ('dashboard.read','workers.read','attendance.read','gantt.read',
'imports.read','reports.read','ai.analyze');

INSERT OR IGNORE INTO employment_types(code,name) VALUES
('INDEFINIDO','Indefinido'),('PLAZO_FIJO','Plazo fijo'),('HONORARIOS','Honorarios'),('OTRO','Otro');

INSERT OR IGNORE INTO work_statuses(code,name) VALUES
('ACTIVO','Activo'),('SUSPENDIDO','Suspendido'),('FINIQUITADO','Finiquitado');

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,description) VALUES
('database_schema_version','1','Versión del esquema de base de datos'),
('attendance_status_catalog_locked','true','Los nueve estados oficiales no deben alterarse'),
('timezone','America/Santiago','Zona horaria de presentación de la aplicación');

-- ============================================================
-- 15. OPERACIONES EQUIVALENTES A PROCEDIMIENTOS ALMACENADOS
-- ============================================================
-- SQLite NO implementa CREATE PROCEDURE. Implementar estas operaciones
-- en servicios del backend usando consultas parametrizadas y transacciones:
--
-- sp_worker_create:
--   BEGIN IMMEDIATE;
--   INSERT INTO workers(...); -- validar RUT en backend (dígito verificador chileno)
--   COMMIT;
--
-- sp_worker_deactivate:
--   UPDATE workers SET is_active=0, updated_at=strftime(...), updated_by=? WHERE worker_id=?;
--
-- sp_attendance_upsert:
--   INSERT INTO attendance(worker_id,attendance_date,status_code,...)
--   VALUES(?,?,?,?,...)
--   ON CONFLICT(worker_id,attendance_date) DO UPDATE SET
--     status_code=excluded.status_code, actual_start=excluded.actual_start,
--     actual_end=excluded.actual_end, late_minutes=excluded.late_minutes,
--     worked_minutes=excluded.worked_minutes, observation=excluded.observation,
--     updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now');
--
-- sp_absence_review:
--   UPDATE absence_cases SET approval_status=?, reviewed_by=?, reviewed_at=?,
--     reviewer_comment=? WHERE absence_id=? AND approval_status='PENDIENTE';
--
-- sp_import_commit (ejecutar dentro de una única transacción):
--   1) Verificar permiso imports.commit en backend.
--   2) Verificar que no existan conflictos ERROR/CRITICAL abiertos.
--   3) Aplicar solo filas con decisión ACCEPT_IMPORTED, EDITED o MERGE.
--   4) Resolver trabajador por RUT; nunca por nombre solamente.
--   5) Insertar/actualizar asistencia mediante UPSERT parametrizado.
--   6) Marcar filas aplicadas y lote COMMITTED.
--   7) COMMIT; ante cualquier error, ROLLBACK.
--
-- sp_dashboard_summary:
--   Consultar v_attendance_daily_summary y v_department_attendance
--   con filtros parametrizados de período, departamento y área.
--
-- IMPORTANTE:
-- - Las validaciones de RUT chileno, RBAC, alcance del supervisor,
--   permisos de datos sensibles, cálculo de turnos/medianoche y reglas
--   de negocio complejas deben ejecutarse también en el backend.
-- - Los triggers no conocen automáticamente el usuario autenticado.
--   El backend debe registrar user_id explícitamente en audit_log.
-- - No almacenar contraseñas en texto plano ni claves API en esta BD.
-- - Para documentos sensibles guardar archivos fuera del directorio público,
--   cifrados y con autorización por endpoint.
-- - Antes de desplegar sobre una BD existente, crear backup y migraciones
--   versionadas; no ejecutar este esquema inicial encima de producción.
-- ============================================================
