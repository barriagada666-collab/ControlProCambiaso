export interface GanttQueryParams {
  dateFrom: string;
  dateTo: string;
  workerId?: string;
  departmentId?: string;
}

export interface AttendanceDay {
  workerId: string;
  departmentId: string;
  workDate: string;
  status: string;
  statusName?: string;
  color?: string;
}

export interface AbsenceSpan {
  workerId: string;
  departmentId: string;
  typeCode: string;
  typeName?: string;
  color?: string;
  status: string;
  startDate: string;
  endDate: string;
}

export interface HolidayDay {
  date: string;
  name: string;
  kind: string;
}

/** Fuentes remotas (Asistencia y Ausencias) inyectadas para poder probarlas sin red. */
export interface GanttSources {
  fetchAttendance(params: GanttQueryParams): Promise<AttendanceDay[]>;
  fetchAbsences(params: GanttQueryParams): Promise<AbsenceSpan[]>;
}

export type GanttKind = 'ATTENDANCE' | 'ABSENCE' | 'HOLIDAY' | 'NONE';

export interface GanttDay {
  date: string;
  weekday: number;
  isWeekend: boolean;
  kind: GanttKind;
  status: string | null;
  label: string;
  color: string;
}

export interface GanttRow {
  workerId: string;
  departmentId: string;
  days: GanttDay[];
}

const ATTENDANCE_COLORS: Record<string, string> = {
  P: '#16A34A',
  AT: '#F59E0B',
  AC: '#0EA5E9',
  AS: '#DC2626',
  PE: '#8B5CF6',
  LIC: '#EC4899',
  LB: '#64748B',
  FE: '#0891B2',
  Vac: '#2563EB',
};

const ATTENDANCE_LABELS: Record<string, string> = {
  P: 'Presente',
  AT: 'Atraso',
  AC: 'Ausente con aviso',
  AS: 'Ausente sin aviso',
  PE: 'Permiso',
  LIC: 'Licencia',
  LB: 'Libre',
  FE: 'Feriado',
  Vac: 'Vacaciones',
};

export const eachDate = (from: string, to: string): string[] => {
  const dates: string[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let time = start; time <= end; time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }
  return dates;
};

const weekdayOf = (date: string): number => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
};

interface RowAccumulator {
  workerId: string;
  departmentId: string;
  attendance: Map<string, AttendanceDay>;
  absences: AbsenceSpan[];
}

/**
 * Combina las tres fuentes en una fila por trabajador y día.
 * Prioridad: asistencia registrada > ausencia aprobada > ausencia pendiente > feriado.
 */
export const buildGantt = (options: {
  dateFrom: string;
  dateTo: string;
  workerId?: string;
  attendance: AttendanceDay[];
  absences: AbsenceSpan[];
  holidays: HolidayDay[];
}): GanttRow[] => {
  const dates = eachDate(options.dateFrom, options.dateTo);
  const holidays = new Map(options.holidays.map((holiday) => [holiday.date, holiday]));
  const rows = new Map<string, RowAccumulator>();

  const ensure = (workerId: string, departmentId: string): RowAccumulator => {
    let row = rows.get(workerId);
    if (!row) {
      row = { workerId, departmentId, attendance: new Map(), absences: [] };
      rows.set(workerId, row);
    }
    return row;
  };

  for (const day of options.attendance) {
    if (options.workerId && day.workerId !== options.workerId) continue;
    ensure(day.workerId, day.departmentId).attendance.set(day.workDate, day);
  }
  for (const span of options.absences) {
    if (options.workerId && span.workerId !== options.workerId) continue;
    if (span.status !== 'APPROVED' && span.status !== 'PENDING') continue;
    ensure(span.workerId, span.departmentId).absences.push(span);
  }

  return [...rows.values()]
    .map((row) => ({
      workerId: row.workerId,
      departmentId: row.departmentId,
      days: dates.map((date): GanttDay => {
        const weekday = weekdayOf(date);
        const isWeekend = weekday >= 6;
        const attendance = row.attendance.get(date);
        if (attendance) {
          return {
            date,
            weekday,
            isWeekend,
            kind: 'ATTENDANCE',
            status: attendance.status,
            label: attendance.statusName ?? ATTENDANCE_LABELS[attendance.status] ?? attendance.status,
            color: attendance.color ?? ATTENDANCE_COLORS[attendance.status] ?? '#64748B',
          };
        }
        const approved = row.absences.find(
          (span) => span.status === 'APPROVED' && span.startDate <= date && span.endDate >= date,
        );
        const pending =
          approved ??
          row.absences.find(
            (span) => span.status === 'PENDING' && span.startDate <= date && span.endDate >= date,
          );
        if (pending) {
          const name = pending.typeName ?? pending.typeCode;
          return {
            date,
            weekday,
            isWeekend,
            kind: 'ABSENCE',
            status: pending.typeCode,
            label: pending.status === 'PENDING' ? `${name} (pendiente)` : name,
            color: pending.color ?? '#8B5CF6',
          };
        }
        const holiday = holidays.get(date);
        if (holiday) {
          return {
            date,
            weekday,
            isWeekend,
            kind: 'HOLIDAY',
            status: 'FE',
            label: holiday.name,
            color: ATTENDANCE_COLORS.FE ?? '#0891B2',
          };
        }
        return {
          date,
          weekday,
          isWeekend,
          kind: 'NONE',
          status: null,
          label: isWeekend ? 'Fin de semana' : 'Sin registro',
          color: isWeekend ? '#E2E8F0' : '#F8FAFC',
        };
      }),
    }))
    .sort((a, b) => a.departmentId.localeCompare(b.departmentId) || a.workerId.localeCompare(b.workerId));
};
