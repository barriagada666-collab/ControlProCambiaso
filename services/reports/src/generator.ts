import type { AuthUser } from '@controlpro/platform';
import type {
  AbsenceRecord,
  AbsenceSummaryRow,
  AttendanceRecord,
  AttendanceSummaryRow,
  ReportResult,
  ReportTemplate,
  ReportTable,
  WorkerRecord,
} from './domain.js';

export interface RangeParams {
  dateFrom: string;
  dateTo: string;
  departmentId?: string;
  departmentIds?: string[];
  workerId?: string;
}

export interface SourceContext {
  user?: AuthUser;
  correlationId?: string;
}

/** Fuentes remotas inyectadas: el servicio de informes nunca toca otra base de datos. */
export interface ReportSources {
  listWorkers(
    params: {
      departmentId?: string;
      departmentIds?: string[];
      workerId?: string;
    },
    context?: SourceContext,
  ): Promise<WorkerRecord[]>;
  listAttendance(params: RangeParams): Promise<AttendanceRecord[]>;
  attendanceSummary(params: RangeParams): Promise<AttendanceSummaryRow[]>;
  listAbsences(params: RangeParams): Promise<AbsenceRecord[]>;
  absenceSummary(params: RangeParams): Promise<AbsenceSummaryRow[]>;
}

const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const round = (value: number): number => Math.round(value * 100) / 100;

const countBy = <T>(items: T[], key: (item: T) => string): Record<string, number> =>
  items.reduce<Record<string, number>>((acc, item) => {
    const name = key(item);
    acc[name] = (acc[name] ?? 0) + 1;
    return acc;
  }, {});

const attendanceTotals = (summary: AttendanceSummaryRow[]) => {
  const programmed = summary.reduce((sum, row) => sum + num(row.programmedDays), 0);
  const attended = summary.reduce((sum, row) => sum + num(row.attendedDays), 0);
  return {
    programmedDays: programmed,
    attendedDays: attended,
    absentDays: summary.reduce((sum, row) => sum + num(row.absentDays), 0),
    lateDays: summary.reduce((sum, row) => sum + num(row.lateDays), 0),
    lateMinutes: summary.reduce((sum, row) => sum + num(row.lateMinutes), 0),
    justifiedDays: summary.reduce((sum, row) => sum + num(row.justifiedDays), 0),
    attendanceRate: programmed > 0 ? round((attended / programmed) * 100) : null,
  };
};

const absenceTotals = (summary: AbsenceSummaryRow[]) => ({
  permits: summary.reduce((sum, row) => sum + num(row.permits), 0),
  licenses: summary.reduce((sum, row) => sum + num(row.licenses), 0),
  vacations: summary.reduce((sum, row) => sum + num(row.vacations), 0),
  unjustifiedDays: summary.reduce((sum, row) => sum + num(row.unjustifiedDays), 0),
  totalDays: summary.reduce((sum, row) => sum + num(row.totalDays), 0),
});

const workerName = (worker: WorkerRecord | undefined): string =>
  worker?.fullName ?? (worker ? `${worker.firstName} ${worker.lastName}`.trim() : '');

const workerIndex = async (
  params: RangeParams,
  sources: ReportSources,
  context?: SourceContext,
): Promise<Map<string, WorkerRecord>> => {
  const workers = await sources.listWorkers(
    {
      departmentId: params.departmentId,
      departmentIds: params.departmentIds,
      workerId: params.workerId,
    },
    context,
  );
  return new Map(workers.map((worker) => [worker.id, worker]));
};

const buildAttendance = async (
  params: RangeParams,
  sources: ReportSources,
  context?: SourceContext,
): Promise<ReportResult> => {
  const [records, summaryRows, workers] = await Promise.all([
    sources.listAttendance(params),
    sources.attendanceSummary(params),
    workerIndex(params, sources, context),
  ]);
  const totals = attendanceTotals(summaryRows);
  const table: ReportTable = {
    columns: [
      'workerId',
      'rut',
      'workerName',
      'departmentId',
      'departmentName',
      'workDate',
      'status',
      'statusName',
      'checkIn',
      'checkOut',
      'lateMinutes',
      'justification',
      'notes',
    ],
    rows: records.map((record) => {
      const worker = workers.get(record.workerId);
      return {
        workerId: record.workerId,
        rut: worker?.rut ?? '',
        workerName: workerName(worker),
        departmentId: record.departmentId,
        departmentName: worker?.departmentName ?? '',
        workDate: record.workDate,
        status: record.status,
        statusName: record.statusName ?? record.status,
        checkIn: record.checkIn ?? '',
        checkOut: record.checkOut ?? '',
        lateMinutes: record.lateMinutes ?? 0,
        justification: record.justification ?? '',
        notes: record.notes ?? '',
      };
    }),
  };
  return {
    template: 'ATTENDANCE_PERIOD',
    generatedAt: new Date().toISOString(),
    params: { ...params },
    summary: {
      ...totals,
      records: records.length,
      workers: summaryRows.length,
      byStatus: countBy(records, (record) => record.status),
    },
    table,
  };
};

const buildAbsences = async (
  params: RangeParams,
  sources: ReportSources,
  context?: SourceContext,
): Promise<ReportResult> => {
  const [records, summaryRows, workers] = await Promise.all([
    sources.listAbsences(params),
    sources.absenceSummary(params),
    workerIndex(params, sources, context),
  ]);
  const table: ReportTable = {
    columns: [
      'workerId',
      'rut',
      'workerName',
      'departmentId',
      'departmentName',
      'typeCode',
      'typeName',
      'status',
      'startDate',
      'endDate',
      'daysCount',
    ],
    rows: records.map((record) => {
      const worker = workers.get(record.workerId);
      return {
        workerId: record.workerId,
        rut: worker?.rut ?? '',
        workerName: workerName(worker),
        departmentId: record.departmentId,
        departmentName: worker?.departmentName ?? '',
        typeCode: record.typeCode,
        typeName: record.typeName ?? record.typeCode,
        status: record.status,
        startDate: record.startDate,
        endDate: record.endDate,
        daysCount: record.daysCount ?? 0,
      };
    }),
  };
  return {
    template: 'ABSENCES_PERIOD',
    generatedAt: new Date().toISOString(),
    params: { ...params },
    summary: {
      ...absenceTotals(summaryRows),
      records: records.length,
      workers: summaryRows.length,
      byType: countBy(records, (record) => record.typeCode),
      byStatus: countBy(records, (record) => record.status),
    },
    table,
  };
};

const buildRoster = async (
  params: { departmentId?: string; departmentIds?: string[]; workerId?: string },
  sources: ReportSources,
  context?: SourceContext,
): Promise<ReportResult> => {
  const workers = await sources.listWorkers(params, context);
  const table: ReportTable = {
    columns: [
      'rut',
      'fullName',
      'departmentId',
      'departmentName',
      'positionName',
      'laborStatus',
      'active',
    ],
    rows: workers.map((worker) => ({
      rut: worker.rut,
      fullName: worker.fullName ?? `${worker.firstName} ${worker.lastName}`.trim(),
      departmentId: worker.departmentId,
      departmentName: worker.departmentName ?? '',
      positionName: worker.positionName ?? '',
      laborStatus: worker.laborStatus ?? '',
      active: worker.active,
    })),
  };
  return {
    template: 'WORKER_ROSTER',
    generatedAt: new Date().toISOString(),
    params: { ...params },
    summary: {
      workers: workers.length,
      active: workers.filter((worker) => worker.active).length,
      inactive: workers.filter((worker) => !worker.active).length,
      departments: new Set(workers.map((worker) => worker.departmentId)).size,
    },
    table,
  };
};

const buildDashboard = async (
  params: RangeParams,
  sources: ReportSources,
  context?: SourceContext,
): Promise<ReportResult> => {
  const [attendanceRows, absencesRows, workers] = await Promise.all([
    sources.attendanceSummary(params),
    sources.absenceSummary(params),
    sources.listWorkers(
      { departmentId: params.departmentId, departmentIds: params.departmentIds },
      context,
    ),
  ]);
  const attendance = attendanceTotals(attendanceRows);
  const absences = absenceTotals(absencesRows);
  return {
    template: 'DASHBOARD_PERIOD',
    generatedAt: new Date().toISOString(),
    params: { ...params },
    summary: {
      workers: workers.length,
      ...attendance,
      ...absences,
      workersWithAttendance: attendanceRows.length,
      workersWithAbsences: absencesRows.length,
    },
    table: null,
  };
};

export const generateReport = async (
  template: ReportTemplate,
  params: RangeParams | { departmentId?: string; workerId?: string },
  sources: ReportSources,
  context?: SourceContext,
): Promise<{ rowCount: number; result: ReportResult }> => {
  let result: ReportResult;
  switch (template) {
    case 'ATTENDANCE_PERIOD':
      result = await buildAttendance(params as RangeParams, sources, context);
      break;
    case 'ABSENCES_PERIOD':
      result = await buildAbsences(params as RangeParams, sources, context);
      break;
    case 'WORKER_ROSTER':
      result = await buildRoster(params, sources, context);
      break;
    case 'DASHBOARD_PERIOD':
      result = await buildDashboard(params as RangeParams, sources, context);
      break;
  }
  const rowCount = result.table ? result.table.rows.length : num(result.summary.workers);
  return { rowCount, result };
};

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Exporta el informe a CSV (tabla) o a un CSV clave/valor cuando solo hay indicadores. */
export const toCsv = (result: ReportResult): string => {
  if (!result.table) {
    const lines = ['indicador,valor'];
    for (const [key, value] of Object.entries(result.summary)) {
      lines.push(`${csvCell(key)},${csvCell(value)}`);
    }
    return lines.join('\n');
  }
  const lines = [result.table.columns.map(csvCell).join(',')];
  for (const row of result.table.rows) {
    lines.push(result.table.columns.map((column) => csvCell(row[column])).join(','));
  }
  return lines.join('\n');
};
