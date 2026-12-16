/** Estados de asistencia (mismos valores que el frontend). */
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
