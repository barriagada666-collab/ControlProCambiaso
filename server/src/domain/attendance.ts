/** Estados base de asistencia (mismos valores que el frontend). */
export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Presente',
  ABSENT: 'Ausente',
  LATE: 'Atraso',
  LICENSE: 'Licencia',
  VACATION: 'Vacaciones',
  PERMIT: 'Permiso',
};

export interface AttendanceTypeSeed {
  code: string;
  name: string;
  shortCode: string;
  baseStatus: AttendanceStatus;
  color: string;
  requiresReason: boolean;
  requiresDocument: boolean;
  countsAsAbsence: boolean;
  active: boolean;
  isSystem: boolean;
  sortOrder: number;
}

export const DEFAULT_ATTENDANCE_TYPES: AttendanceTypeSeed[] = [
  { code: 'PRESENT', name: 'Presente', shortCode: 'P', baseStatus: 'PRESENT', color: '#10b981', requiresReason: false, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 10 },
  { code: 'ABSENT', name: 'Inasistencia', shortCode: 'AS', baseStatus: 'ABSENT', color: '#ef4444', requiresReason: false, requiresDocument: false, countsAsAbsence: true, active: true, isSystem: true, sortOrder: 20 },
  { code: 'ABSENT_JUSTIFIED', name: 'Inasistencia justificada', shortCode: 'AC', baseStatus: 'ABSENT', color: '#f59e0b', requiresReason: true, requiresDocument: false, countsAsAbsence: true, active: true, isSystem: true, sortOrder: 30 },
  { code: 'LICENSE', name: 'Licencia médica', shortCode: 'LM', baseStatus: 'LICENSE', color: '#ec4899', requiresReason: false, requiresDocument: true, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 40 },
  { code: 'PERMIT', name: 'Permiso administrativo', shortCode: 'PA', baseStatus: 'PERMIT', color: '#a855f7', requiresReason: true, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 50 },
  { code: 'VACATION', name: 'Vacaciones', shortCode: 'V', baseStatus: 'VACATION', color: '#3b82f6', requiresReason: false, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 60 },
  { code: 'LATE', name: 'Atraso', shortCode: 'AT', baseStatus: 'LATE', color: '#f97316', requiresReason: false, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 70 },
  { code: 'UNPAID_PERMIT', name: 'Permiso sin goce de sueldo', shortCode: 'PSG', baseStatus: 'PERMIT', color: '#6366f1', requiresReason: true, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 80 },
  { code: 'COMMISSION', name: 'Comisión de servicio', shortCode: 'CS', baseStatus: 'PRESENT', color: '#0ea5e9', requiresReason: true, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 90 },
  { code: 'TRAINING', name: 'Capacitación', shortCode: 'CAP', baseStatus: 'PRESENT', color: '#14b8a6', requiresReason: true, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 100 },
  { code: 'SUSPENSION', name: 'Suspensión', shortCode: 'SUS', baseStatus: 'ABSENT', color: '#b91c1c', requiresReason: true, requiresDocument: true, countsAsAbsence: true, active: true, isSystem: true, sortOrder: 110 },
  { code: 'OTHER', name: 'Otro', shortCode: 'OT', baseStatus: 'PERMIT', color: '#64748b', requiresReason: true, requiresDocument: false, countsAsAbsence: false, active: true, isSystem: true, sortOrder: 120 },
];
