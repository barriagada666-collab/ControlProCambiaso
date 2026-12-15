import { AttendanceStatus, UserRole } from '../types/domain';

/**
 * Configuración global de la aplicación.
 */
export const APP_CONFIG = {
  brandName: 'AsistenciaPro',
  companyName: 'ControlPro Cambiaso',
  apiBaseUrl: '',
  logoDimensions: { width: 150, height: 50 },
  defaultSections: ['Extrusión', 'Sellado', 'Alusa', 'Recuperado', 'Mantenimiento', 'Bodega'],
  businessRules: {
    minAttendanceThreshold: 0.85,
    maxConsecutiveAbsences: 3,
    workingDays: [1, 2, 3, 4, 5],
    defaultStart: '08:00',
    defaultEnd: '17:00',
  },
  themeStorageKey: 'asistenciapro_theme_mode',
  workersStorageKey: 'asistenciapro_workers_v1',
  attendanceStorageKey: 'asistenciapro_attendance_v1',
  sectionsStorageKey: 'asistenciapro_sections',
  usersStorageKey: 'asistenciapro_users_v1',
  auditStorageKey: 'asistenciapro_audit_v1',
  importsStorageKey: 'asistenciapro_imports_v1',
  analysesStorageKey: 'asistenciapro_analyses_v1',
  schedulesStorageKey: 'asistenciapro_schedules_v1',
  configStorageKey: 'asistenciapro_config_v1',
  sessionStorageKey: 'asistenciapro_session_v1',
  mappingsStorageKey: 'asistenciapro_mappings_v1',
  schemaVersion: 2,
  limits: {
    maxImportFileBytes: 10 * 1024 * 1024,
    maxImportRows: 20_000,
    maxCommentLength: 500,
    maxPhotoChars: 120_000,
    maxAuditEntries: 3000,
    maxImports: 300,
    maxAnalyses: 300,
  },
} as const;

export type StatusCategory = 'PRESENT' | 'ABSENT' | 'JUSTIFIED' | 'LATE' | 'NON_WORKING';

export interface StatusConfig {
  code: AttendanceStatus;
  label: string;
  description: string;
  category: StatusCategory;
  /** Hex oficial para exportaciones y Gantt. */
  color: string;
  textColor: string;
  countsAsWorked: boolean;
  countsAsAbsence: boolean;
  requiresJustification: boolean;
  style: {
    bg: string;
    text: string;
    border: string;
    indicator: string;
  };
}

const status = (
  code: AttendanceStatus,
  label: string,
  description: string,
  category: StatusCategory,
  color: string,
  textColor: string,
  flags: Partial<Pick<StatusConfig, 'countsAsWorked' | 'countsAsAbsence' | 'requiresJustification'>>,
  style: StatusConfig['style']
): StatusConfig => ({
  code, label, description, category, color, textColor,
  countsAsWorked: flags.countsAsWorked ?? false,
  countsAsAbsence: flags.countsAsAbsence ?? false,
  requiresJustification: flags.requiresJustification ?? false,
  style,
});

/**
 * Catálogo oficial de nueve estados. Los colores base son los exigidos por la
 * especificación y pueden personalizarse desde Configuración.
 */
export const STATUS_CONFIG: Record<AttendanceStatus, StatusConfig> = {
  [AttendanceStatus.PRESENT]: status(
    AttendanceStatus.PRESENT, 'Presente', 'Asistencia registrada', 'PRESENT', '#10b981', '#ffffff',
    { countsAsWorked: true },
    { bg: 'bg-emerald-50 dark:bg-emerald-900/20', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-200 dark:border-emerald-800', indicator: 'bg-emerald-500' }
  ),
  [AttendanceStatus.ABSENT_WITH_NOTICE]: status(
    AttendanceStatus.ABSENT_WITH_NOTICE, 'Ausente con aviso', 'Ausencia informada, justificación pendiente', 'JUSTIFIED', '#3b82f6', '#ffffff',
    { countsAsAbsence: true, requiresJustification: true },
    { bg: 'bg-blue-50 dark:bg-blue-900/20', text: 'text-blue-700 dark:text-blue-300', border: 'border-blue-200 dark:border-blue-800', indicator: 'bg-blue-500' }
  ),
  [AttendanceStatus.ABSENT]: status(
    AttendanceStatus.ABSENT, 'Ausente sin aviso', 'Ausencia no informada', 'ABSENT', '#ef4444', '#ffffff',
    { countsAsAbsence: true },
    { bg: 'bg-red-50 dark:bg-red-900/20', text: 'text-red-700 dark:text-red-300', border: 'border-red-200 dark:border-red-800', indicator: 'bg-red-500' }
  ),
  [AttendanceStatus.LATE]: status(
    AttendanceStatus.LATE, 'Atraso', 'Asistencia con atraso', 'LATE', '#f97316', '#ffffff',
    { countsAsWorked: true },
    { bg: 'bg-amber-50 dark:bg-amber-900/20', text: 'text-amber-700 dark:text-amber-300', border: 'border-amber-200 dark:border-amber-800', indicator: 'bg-amber-500' }
  ),
  [AttendanceStatus.PERMIT]: status(
    AttendanceStatus.PERMIT, 'Permiso', 'Permiso autorizado', 'JUSTIFIED', '#a855f7', '#ffffff',
    { requiresJustification: true },
    { bg: 'bg-purple-50 dark:bg-purple-900/20', text: 'text-purple-700 dark:text-purple-300', border: 'border-purple-200 dark:border-purple-800', indicator: 'bg-purple-500' }
  ),
  [AttendanceStatus.LICENSE]: status(
    AttendanceStatus.LICENSE, 'Licencia', 'Licencia médica u otra licencia', 'JUSTIFIED', '#64748b', '#ffffff',
    { requiresJustification: true },
    { bg: 'bg-slate-100 dark:bg-slate-800', text: 'text-slate-700 dark:text-slate-300', border: 'border-slate-300 dark:border-slate-600', indicator: 'bg-slate-500' }
  ),
  [AttendanceStatus.FREE]: status(
    AttendanceStatus.FREE, 'Libre', 'Día libre sin jornada laboral', 'NON_WORKING', '#9ca3af', '#ffffff',
    {},
    { bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-600 dark:text-gray-300', border: 'border-gray-200 dark:border-gray-700', indicator: 'bg-gray-400' }
  ),
  [AttendanceStatus.HOLIDAY]: status(
    AttendanceStatus.HOLIDAY, 'Feriado', 'Feriado oficial', 'NON_WORKING', '#86efac', '#14532d',
    {},
    { bg: 'bg-green-50 dark:bg-green-900/20', text: 'text-green-700 dark:text-green-300', border: 'border-green-200 dark:border-green-800', indicator: 'bg-green-300' }
  ),
  [AttendanceStatus.VACATION]: status(
    AttendanceStatus.VACATION, 'Vacaciones', 'Vacaciones aprobadas', 'JUSTIFIED', '#0ea5e9', '#ffffff',
    { requiresJustification: true },
    { bg: 'bg-sky-50 dark:bg-sky-900/20', text: 'text-sky-700 dark:text-sky-300', border: 'border-sky-200 dark:border-sky-800', indicator: 'bg-sky-500' }
  ),
};

export interface AppRoute {
  path: string;
  label: string;
  roles: UserRole[];
  icon: string;
  group: 'Operación' | 'Análisis' | 'Administración';
}

export const APP_ROUTES: AppRoute[] = [
  { path: 'dashboard', label: 'Dashboard', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'chart', group: 'Operación' },
  { path: 'workers', label: 'Trabajadores', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'users', group: 'Operación' },
  { path: 'attendance', label: 'Asistencia', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'check', group: 'Operación' },
  { path: 'imports', label: 'Importar', roles: [UserRole.ADMIN], icon: 'upload', group: 'Operación' },
  { path: 'ai', label: 'Análisis IA', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'grid', group: 'Análisis' },
  { path: 'reports', label: 'Reportes', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'list', group: 'Análisis' },
  { path: 'users', label: 'Usuarios', roles: [UserRole.ADMIN], icon: 'users', group: 'Administración' },
  { path: 'departments', label: 'Departamentos', roles: [UserRole.ADMIN], icon: 'grid', group: 'Administración' },
  { path: 'schedules', label: 'Horarios', roles: [UserRole.ADMIN], icon: 'history', group: 'Administración' },
  { path: 'audit', label: 'Auditoría', roles: [UserRole.ADMIN], icon: 'alert', group: 'Administración' },
  { path: 'settings', label: 'Configuración', roles: [UserRole.ADMIN], icon: 'refresh', group: 'Administración' },
  { path: 'archive', label: 'Archivo', roles: [UserRole.ADMIN, UserRole.SUPERVISOR], icon: 'archive', group: 'Operación' },
];
