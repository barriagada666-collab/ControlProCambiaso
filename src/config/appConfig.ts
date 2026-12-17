
import { AttendanceStatus, UserRole } from '../types/domain';
import { OFFICIAL_ATTENDANCE_CATALOG, PE_INITIAL_REASONS } from '../domain/attendanceCatalog';

/**
 * Configuración Global de la Aplicación
 */
export const APP_CONFIG = {
  version: '1.2.2',
  brandName: 'Cambiaso — ControlPro',
  apiBaseUrl: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) ? String(import.meta.env.VITE_API_URL).replace(/\/$/, '') : '',
  logoDimensions: { width: 150, height: 50 },
  defaultSections: ['Extrusión', 'Sellado', 'Alusa', 'Recuperado', 'Mantenimiento', 'Bodega'],
  businessRules: {
    minAttendanceThreshold: 0.85, // 85%
    maxConsecutiveAbsences: 3,
    workingDays: [1, 2, 3, 4, 5], // Lun-Vie
  },
  themeStorageKey: 'asistenciapro_theme_mode',
  workersStorageKey: 'asistenciapro_workers_v1',
  attendanceStorageKey: 'asistenciapro_attendance_v1',
  sectionsStorageKey: 'asistenciapro_sections',
  catalogStorageKey: 'asistenciapro_catalog_v1',
  historyStorageKey: 'asistenciapro_history_v1',
  importAuditStorageKey: 'asistenciapro_import_audit_v1',
  authTokenStorageKey: 'asistenciapro_auth_token',
  authUserStorageKey: 'asistenciapro_auth_user',
  limits: {
    maxImportFileBytes: 5 * 1024 * 1024,
    maxImportRows: 20_000,
    maxCommentLength: 500,
    maxPhotoChars: 120_000,
    workersPageSize: 24,
  },
};

/**
 * Constantes de UI para Estados de Asistencia
 */
export const STATUS_CONFIG: Record<AttendanceStatus, { 
  label: string; 
  category: 'PRESENT' | 'ABSENT' | 'JUSTIFIED' | 'LATE' | 'REST' | 'COMPENSATORY';
  style: {
    bg: string;
    text: string;
    border: string;
    indicator: string;
  }
}> = {
  [AttendanceStatus.PRESENT]: { 
    label: 'Presente', 
    category: 'PRESENT',
    style: {
      bg: 'bg-emerald-50 dark:bg-emerald-900/20',
      text: 'text-emerald-700 dark:text-emerald-300',
      border: 'border-emerald-200 dark:border-emerald-800',
      indicator: 'bg-emerald-500'
    }
  },
  [AttendanceStatus.LATE]: { 
    label: 'Atraso', 
    category: 'LATE',
    style: {
      bg: 'bg-amber-50 dark:bg-amber-900/20',
      text: 'text-amber-700 dark:text-amber-300',
      border: 'border-amber-200 dark:border-amber-800',
      indicator: 'bg-amber-500'
    }
  },
  [AttendanceStatus.ABSENT]: { 
    label: 'Inasistencia', 
    category: 'ABSENT',
    style: {
      bg: 'bg-red-50 dark:bg-red-900/20',
      text: 'text-red-700 dark:text-red-300',
      border: 'border-red-200 dark:border-red-800',
      indicator: 'bg-red-500'
    }
  },
  [AttendanceStatus.LICENSE]: { 
    label: 'Licencia médica', 
    category: 'JUSTIFIED',
    style: {
      bg: 'bg-purple-50 dark:bg-purple-900/20',
      text: 'text-purple-700 dark:text-purple-300',
      border: 'border-purple-200 dark:border-purple-800',
      indicator: 'bg-purple-500'
    }
  },
  [AttendanceStatus.VACATION]: { 
    label: 'Vacaciones', 
    category: 'JUSTIFIED',
    style: {
      bg: 'bg-blue-50 dark:bg-blue-900/20',
      text: 'text-blue-700 dark:text-blue-300',
      border: 'border-blue-200 dark:border-blue-800',
      indicator: 'bg-blue-500'
    }
  },
  [AttendanceStatus.PERMIT]: { 
    label: 'Permiso', 
    category: 'JUSTIFIED',
    style: {
      bg: 'bg-pink-50 dark:bg-pink-900/20',
      text: 'text-pink-700 dark:text-pink-300',
      border: 'border-pink-200 dark:border-pink-800',
      indicator: 'bg-pink-500'
    }
  },
  [AttendanceStatus.LIB]: {
    label: 'Libre',
    category: 'REST',
    style: {
      bg: 'bg-teal-50 dark:bg-teal-900/20',
      text: 'text-teal-700 dark:text-teal-300',
      border: 'border-teal-200 dark:border-teal-800',
      indicator: 'bg-teal-500'
    }
  },
  [AttendanceStatus.PC]: {
    label: 'Pacto Compensatorio',
    category: 'COMPENSATORY',
    style: {
      bg: 'bg-indigo-50 dark:bg-indigo-900/20',
      text: 'text-indigo-700 dark:text-indigo-300',
      border: 'border-indigo-200 dark:border-indigo-800',
      indicator: 'bg-indigo-500'
    }
  },
};

export const DEFAULT_ATTENDANCE_CATALOG: import('../types/domain').AttendanceCatalogItem[] = OFFICIAL_ATTENDANCE_CATALOG;

export const DEFAULT_SYSTEM_PARAMETERS = {
  minAttendanceThreshold: 0.85,
  maxConsecutiveAbsences: 3,
  workingDays: [1, 2, 3, 4, 5],
  defaultShift: 'Mañana' as const,
};

export const DEFAULT_REASONS_CATALOG: string[] = [
  ...PE_INITIAL_REASONS,
  'Enfermedad / Reposo médico',
  'Trámite personal',
  'Permiso sindical',
  'Emergencia familiar',
  'Derivado a IST',
  'Locomoción / Atraso',
  'Capacitación interna',
  'Comisión de servicio',
  'Acuerdo compensatorio de jornada',
  'Sin aviso previo',
];

export const DEFAULT_ROLE_PERMISSIONS = {
  ADMIN: ['inicio', 'calendario', 'trabajadores', 'importacion', 'informes', 'mantenedores', 'administracion'],
  SUPERVISOR: ['inicio', 'calendario', 'trabajadores', 'importacion', 'informes', 'mantenedores'],
  VIEWER: ['inicio', 'calendario', 'trabajadores', 'informes'],
};

export const APP_ROUTES = [
  { path: 'inicio' as const, label: 'Inicio', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'chart' },
  { path: 'calendario' as const, label: 'Calendario', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'calendar' },
  { path: 'trabajadores' as const, label: 'Trabajadores', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'users' },
  { path: 'importacion' as const, label: 'Importación IA', roles: [UserRole.ADMIN, UserRole.SUPERVISOR], icon: 'upload' },
  { path: 'informes' as const, label: 'Informes', roles: [UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER], icon: 'trendingDown' },
  { path: 'mantenedores' as const, label: 'Mantenedores', roles: [UserRole.ADMIN, UserRole.SUPERVISOR], icon: 'settings' },
  { path: 'administracion' as const, label: 'Administración', roles: [UserRole.ADMIN], icon: 'shield' },
];
