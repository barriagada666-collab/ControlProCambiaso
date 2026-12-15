import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');

export const REPORT_TEMPLATES = [
  'ATTENDANCE_PERIOD',
  'ABSENCES_PERIOD',
  'WORKER_ROSTER',
  'DASHBOARD_PERIOD',
] as const;
export const REPORT_STATUSES = ['RUNNING', 'COMPLETED', 'FAILED'] as const;
export const EXPORT_FORMATS = ['JSON', 'CSV'] as const;

export type ReportTemplate = (typeof REPORT_TEMPLATES)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

const MAX_RANGE_DAYS = 366;

const rangeFields = z.object({ dateFrom: isoDate, dateTo: isoDate });

export const reportCreateSchema = z
  .object({
    template: z.enum(REPORT_TEMPLATES),
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    departmentId: z.uuid().optional(),
    workerId: z.uuid().optional(),
    format: z.enum(EXPORT_FORMATS).default('JSON'),
  })
  .superRefine((value, ctx) => {
    const needsRange = value.template !== 'WORKER_ROSTER';
    if (needsRange && (!value.dateFrom || !value.dateTo)) {
      ctx.addIssue({
        code: 'custom',
        message: 'El informe requiere dateFrom y dateTo',
        path: ['dateFrom'],
      });
      return;
    }
    if (value.dateFrom && value.dateTo) {
      if (value.dateTo < value.dateFrom) {
        ctx.addIssue({ code: 'custom', message: 'El rango de fechas está invertido', path: ['dateTo'] });
        return;
      }
      const days =
        (Date.parse(`${value.dateTo}T00:00:00Z`) - Date.parse(`${value.dateFrom}T00:00:00Z`)) /
        86_400_000;
      if (days > MAX_RANGE_DAYS) {
        ctx.addIssue({
          code: 'custom',
          message: `El rango máximo es de ${MAX_RANGE_DAYS} días`,
          path: ['dateTo'],
        });
      }
    }
  });

export const reportListSchema = z.object({
  status: z.enum(REPORT_STATUSES).optional(),
  template: z.enum(REPORT_TEMPLATES).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const dashboardQuerySchema = rangeFields.extend({
  departmentId: z.uuid().optional(),
  workerId: z.uuid().optional(),
});

export const exportQuerySchema = z.object({
  format: z.enum(EXPORT_FORMATS).default('JSON'),
});

export const idParamsSchema = z.object({ id: z.uuid() });

export type ReportCreateInput = z.infer<typeof reportCreateSchema>;
export type ReportListQuery = z.infer<typeof reportListSchema>;
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

// ---------------------------------------------------------------------------
// Contratos remotos (solo lectura de otros servicios)
// ---------------------------------------------------------------------------
export interface WorkerRecord {
  id: string;
  rut: string;
  firstName: string;
  lastName: string;
  fullName?: string;
  departmentId: string;
  departmentName?: string | null;
  positionName?: string | null;
  laborStatus?: string;
  active: boolean;
}

export interface AttendanceRecord {
  id: string;
  workerId: string;
  departmentId: string;
  workDate: string;
  status: string;
  statusName?: string;
  checkIn?: string | null;
  checkOut?: string | null;
  lateMinutes?: number;
  justification?: string;
  notes?: string;
}

export interface AttendanceSummaryRow {
  workerId: string;
  departmentId: string;
  programmedDays: number | string;
  attendedDays: number | string;
  absentDays: number | string;
  lateDays: number | string;
  lateMinutes: number | string;
  justifiedDays: number | string;
  attendanceRate: number | string | null;
}

export interface AbsenceRecord {
  id: string;
  workerId: string;
  departmentId: string;
  typeCode: string;
  typeName?: string;
  status: string;
  startDate: string;
  endDate: string;
  daysCount?: number;
}

export interface AbsenceSummaryRow {
  workerId: string;
  departmentId: string;
  permits: number | string;
  licenses: number | string;
  vacations: number | string;
  unjustifiedDays: number | string;
  totalDays: number | string;
}

export interface WorkerPage {
  data: WorkerRecord[];
  total: number;
}

export interface ReportTable {
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface ReportResult {
  template: ReportTemplate;
  generatedAt: string;
  params: Record<string, unknown>;
  summary: Record<string, unknown>;
  table: ReportTable | null;
}

export interface ReportRunRow {
  id: string;
  template_code: string;
  template_name: string;
  module: string;
  report_type: string;
  params: Record<string, unknown>;
  department_ids: string[];
  requested_by: string | null;
  requested_by_username: string;
  requested_by_role: string;
  status: ReportStatus;
  row_count: number | null;
  result: ReportResult | null;
  error_message: string | null;
  correlation_id: string | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
  duration_seconds: number | string | null;
}

export interface ReportRun {
  id: string;
  template: string;
  templateName: string;
  module: string;
  params: Record<string, unknown>;
  departmentIds: string[];
  requestedBy: string | null;
  requestedByUsername: string;
  requestedByRole: string;
  status: ReportStatus;
  rowCount: number | null;
  errorMessage: string | null;
  correlationId: string | null;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
  durationSeconds: number | null;
  result: ReportResult | null;
}

export const toReportRun = (row: ReportRunRow): ReportRun => ({
  id: row.id,
  template: row.template_code,
  templateName: row.template_name,
  module: row.module,
  params: row.params,
  departmentIds: row.department_ids,
  requestedBy: row.requested_by,
  requestedByUsername: row.requested_by_username,
  requestedByRole: row.requested_by_role,
  status: row.status,
  rowCount: row.row_count,
  errorMessage: row.error_message,
  correlationId: row.correlation_id,
  startedAt: row.started_at,
  completedAt: row.completed_at,
  createdAt: row.created_at,
  durationSeconds: row.duration_seconds === null ? null : Number(row.duration_seconds),
  result: row.result,
});
