import { z } from 'zod';
import { paginationSchema, toDateKey } from '@controlpro/platform';

export const ATTENDANCE_STATUSES = ['P', 'AC', 'AS', 'AT', 'PE', 'LIC', 'LB', 'FE', 'Vac'] as const;
export type AttendanceStatusCode = (typeof ATTENDANCE_STATUSES)[number];

export const SOURCES = ['MANUAL', 'IMPORT', 'AI', 'SYSTEM'] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const isoDateTime = z.iso.datetime({ offset: true, error: 'Fecha y hora ISO con zona horaria' });
const optionalDateTime = z.union([isoDateTime, z.literal(''), z.null()]).optional();
const optionalText = (max: number) =>
  z.union([z.string().trim().max(max), z.null()]).optional();

const minutes = z.number().int().min(0).max(1440).default(0);

const recordBase = {
  status: z.enum(ATTENDANCE_STATUSES),
  checkIn: optionalDateTime,
  checkOut: optionalDateTime,
  lateMinutes: minutes,
  earlyLeaveMinutes: minutes,
  overtimeMinutes: minutes,
  notifiedAt: optionalDateTime,
  noticeReceiver: optionalText(160),
  justification: z.string().trim().max(2000).default(''),
  supportDocumentUrl: optionalText(500),
  notes: z.string().trim().max(2000).default(''),
};

const refineRecord = (
  value: {
    status: AttendanceStatusCode;
    checkIn?: string | null;
    checkOut?: string | null;
    lateMinutes?: number;
    notifiedAt?: string | null;
    noticeReceiver?: string | null;
  },
  ctx: z.RefinementCtx,
): void => {
  if (value.checkIn && value.checkOut && new Date(value.checkOut) <= new Date(value.checkIn)) {
    ctx.addIssue({ code: 'custom', message: 'La salida debe ser posterior a la entrada', path: ['checkOut'] });
  }
  if (value.status === 'AT' && !value.lateMinutes) {
    ctx.addIssue({ code: 'custom', message: 'El estado AT exige minutos de atraso', path: ['lateMinutes'] });
  }
  if (value.status === 'AC' && (!value.notifiedAt || !value.noticeReceiver)) {
    ctx.addIssue({
      code: 'custom',
      message: 'El estado AC exige fecha/hora de aviso y receptor',
      path: ['notifiedAt'],
    });
  }
};

export const attendanceCreateSchema = z
  .object({
    workerId: z.uuid(),
    workDate: isoDate,
    source: z.enum(SOURCES).default('MANUAL'),
    externalRef: optionalText(160),
    ...recordBase,
  })
  .superRefine(refineRecord);

export const attendanceUpdateSchema = z.object(recordBase).superRefine(refineRecord);

export const attendanceListSchema = paginationSchema.extend({
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  workerId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  status: z.enum(ATTENDANCE_STATUSES).optional(),
  source: z.enum(SOURCES).optional(),
});

export const attendanceSummarySchema = z.object({
  dateFrom: isoDate,
  dateTo: isoDate,
  workerId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
});

export const attendanceBulkSchema = z.object({
  records: z.array(attendanceCreateSchema).min(1).max(500),
});

export type AttendanceCreateInput = z.infer<typeof attendanceCreateSchema>;
export type AttendanceUpdateInput = z.infer<typeof attendanceUpdateSchema>;

export interface AttendanceRow {
  id: string;
  worker_id: string;
  department_id: string;
  work_date: Date | string;
  status: string;
  status_name: string;
  counts_as_attendance: boolean;
  is_workday: boolean;
  color: string;
  check_in: Date | string | null;
  check_out: Date | string | null;
  late_minutes: number;
  early_leave_minutes: number;
  overtime_minutes: number;
  notified_at: Date | string | null;
  notice_receiver: string | null;
  justification: string;
  support_document_url: string | null;
  source: string;
  external_ref: string | null;
  notes: string;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface Attendance {
  id: string;
  workerId: string;
  departmentId: string;
  workDate: string;
  status: string;
  statusName: string;
  countsAsAttendance: boolean;
  isWorkday: boolean;
  color: string;
  checkIn: string | null;
  checkOut: string | null;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  notifiedAt: string | null;
  noticeReceiver: string | null;
  justification: string;
  supportDocumentUrl: string | null;
  source: string;
  externalRef: string | null;
  notes: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : value;

export const toAttendance = (row: AttendanceRow): Attendance => ({
  id: row.id,
  workerId: row.worker_id,
  departmentId: row.department_id,
  workDate: toDateKey(row.work_date) ?? '',
  status: row.status,
  statusName: row.status_name,
  countsAsAttendance: row.counts_as_attendance,
  isWorkday: row.is_workday,
  color: row.color,
  checkIn: iso(row.check_in),
  checkOut: iso(row.check_out),
  lateMinutes: row.late_minutes,
  earlyLeaveMinutes: row.early_leave_minutes,
  overtimeMinutes: row.overtime_minutes,
  notifiedAt: iso(row.notified_at),
  noticeReceiver: row.notice_receiver,
  justification: row.justification,
  supportDocumentUrl: row.support_document_url,
  source: row.source,
  externalRef: row.external_ref,
  notes: row.notes,
  version: row.version,
  createdAt: iso(row.created_at) ?? '',
  updatedAt: iso(row.updated_at) ?? '',
});
