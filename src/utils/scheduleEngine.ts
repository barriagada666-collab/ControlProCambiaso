import type {
  ChileanHolidayItem,
  PlanningBootstrapPayload,
  RotatingShiftCode,
  ScheduleExceptionItem,
  SectionHolidayPolicy,
  SectionScheduleConfig,
  WeeklyScheduleMatrix,
  Worker,
  WorkerAssignmentItem,
  WorkScheduleCode,
  WorkScheduleConfig,
} from '../types/domain';
import { addDays, formatDateKey, parseDateKey } from './dateUtils';
import { getOfficialHolidayInfo } from './holidaysUtils';

export const SCHEDULE_LABELS: Record<WorkScheduleCode, string> = {
  MANANA: 'Mañana',
  TARDE: 'Tarde',
  NOCHE: 'Noche',
};

export const ROTATING_SHIFT_CODES: RotatingShiftCode[] = ['A', 'B', 'C', 'D'];

export const DAY_OF_WEEK_LABELS: { key: keyof WeeklyScheduleMatrix; num: number; short: string; label: string }[] = [
  { key: '1', num: 1, short: 'Lu', label: 'Lunes' },
  { key: '2', num: 2, short: 'Ma', label: 'Martes' },
  { key: '3', num: 3, short: 'Mi', label: 'Miércoles' },
  { key: '4', num: 4, short: 'Ju', label: 'Jueves' },
  { key: '5', num: 5, short: 'Vi', label: 'Viernes' },
  { key: '6', num: 6, short: 'Sá', label: 'Sábado' },
  { key: '0', num: 0, short: 'Do', label: 'Domingo' },
];

export const DEFAULT_WORK_SCHEDULES: WorkScheduleConfig[] = [
  { code: 'MANANA', name: 'Mañana', startTime: '07:00', endTime: '15:00', durationMinutes: 480, crossesMidnight: false, enabled: true, color: '#0ea5e9', validFrom: null, validTo: null },
  { code: 'TARDE', name: 'Tarde', startTime: '15:00', endTime: '23:00', durationMinutes: 480, crossesMidnight: false, enabled: true, color: '#f59e0b', validFrom: null, validTo: null },
  { code: 'NOCHE', name: 'Noche', startTime: '23:00', endTime: '07:00', durationMinutes: 480, crossesMidnight: true, enabled: true, color: '#4338ca', validFrom: null, validTo: null },
];

export const workerShiftToScheduleCode = (shift?: string | null): WorkScheduleCode => {
  const norm = String(shift ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (norm === 'tarde') return 'TARDE';
  if (norm === 'noche') return 'NOCHE';
  return 'MANANA';
};

export const scheduleCodeToWorkerShift = (code: WorkScheduleCode): 'Mañana' | 'Tarde' | 'Noche' => {
  if (code === 'TARDE') return 'Tarde';
  if (code === 'NOCHE') return 'Noche';
  return 'Mañana';
};

export const isForbiddenShiftValue = (raw?: string | null): boolean => {
  if (!raw) return false;
  const n = raw.trim().toUpperCase();
  return n === 'TOD' || n === 'TURNO_TOD';
};

/** Calcula duración y si cruza medianoche para cualquier par HH:mm. */
export const calculateScheduleDuration = (startTime: string, endTime: string): { durationMinutes: number; crossesMidnight: boolean } => {
  const m1 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startTime.trim());
  const m2 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(endTime.trim());
  if (!m1 || !m2) return { durationMinutes: 480, crossesMidnight: false };
  const sMin = Number(m1[1]) * 60 + Number(m1[2]);
  const eMin = Number(m2[1]) * 60 + Number(m2[2]);
  if (eMin > sMin) return { durationMinutes: eMin - sMin, crossesMidnight: false };
  if (eMin < sMin) return { durationMinutes: 24 * 60 - sMin + eMin, crossesMidnight: true };
  return { durationMinutes: 1440, crossesMidnight: true };
};

export const buildEmptyWeeklyMatrix = (): WeeklyScheduleMatrix => ({
  '0': { morning: false, afternoon: false, night: false, isRestDay: true },
  '1': { morning: false, afternoon: false, night: false, isRestDay: true },
  '2': { morning: false, afternoon: false, night: false, isRestDay: true },
  '3': { morning: false, afternoon: false, night: false, isRestDay: true },
  '4': { morning: false, afternoon: false, night: false, isRestDay: true },
  '5': { morning: false, afternoon: false, night: false, isRestDay: true },
  '6': { morning: false, afternoon: false, night: false, isRestDay: true },
});

export const getInitialSectionPreset = (sectionName: string): {
  weeklyMatrix: WeeklyScheduleMatrix;
  holidayPolicy: SectionHolidayPolicy;
} => {
  const key = sectionName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (key === 'sellado') {
    const m = buildEmptyWeeklyMatrix();
    (['1', '2', '3', '4', '5', '6'] as const).forEach(d => {
      m[d] = { morning: true, afternoon: true, night: false, isRestDay: false };
    });
    return { weeklyMatrix: m, holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false } };
  }
  if (key === 'extrusion') {
    const m = buildEmptyWeeklyMatrix();
    (['1', '2', '3', '4', '5', '6'] as const).forEach(d => {
      m[d] = { morning: true, afternoon: true, night: true, isRestDay: false };
    });
    return { weeklyMatrix: m, holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false } };
  }
  const m = buildEmptyWeeklyMatrix();
  (['1', '2', '3', '4', '5'] as const).forEach(d => {
    m[d] = { morning: true, afternoon: false, night: false, isRestDay: false };
  });
  return { weeklyMatrix: m, holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false } };
};

export const validateSectionMatrixContradictions = (matrix: WeeklyScheduleMatrix): string[] => {
  const warnings: string[] = [];
  for (const d of DAY_OF_WEEK_LABELS) {
    const cell = matrix[d.key];
    if (!cell) continue;
    const anyOn = cell.morning || cell.afternoon || cell.night;
    if (cell.isRestDay && anyOn) {
      warnings.push(`${d.label} está marcado como descanso pero tiene jornadas activas.`);
    } else if (!cell.isRestDay && !anyOn) {
      warnings.push(`${d.label} es laboral pero no tiene ninguna jornada habilitada (Mañana/Tarde/Noche).`);
    }
  }
  return warnings;
};

export const deriveHolidaySchedules = (policy: SectionHolidayPolicy): WorkScheduleCode[] => {
  if (policy.mode === 'NO_WORK') return [];
  if (policy.mode === 'MORNING_ONLY') return ['MANANA'];
  if (policy.mode === 'MORNING_AFTERNOON') return ['MANANA', 'TARDE'];
  if (policy.mode === 'ALL_SHIFTS' || policy.mode === 'WORK_ALL') return ['MANANA', 'TARDE', 'NOCHE'];
  const out: WorkScheduleCode[] = [];
  if (policy.morning) out.push('MANANA');
  if (policy.afternoon) out.push('TARDE');
  if (policy.night) out.push('NOCHE');
  return out;
};

export interface ResolvedWorkerDaySchedule {
  dateKey: string;
  isWorkingDay: boolean;
  isRestDay: boolean;
  holiday: ChileanHolidayItem | null;
  exception: ScheduleExceptionItem | null;
  assignment: WorkerAssignmentItem | null;
  enabledSchedules: WorkScheduleCode[];
  effectiveSchedule: WorkScheduleCode;
  effectiveShift: RotatingShiftCode | null;
  scheduledHours: number;
  crossesMidnight: boolean;
  scheduleWindowText: string;
  startTime: string;
  endTime: string;
  endDateKey: string;
  sourceLabel: string;
  legalWarning: string | null;
}

export const resolveWorkerDaySchedule = (
  worker: Worker,
  dateKey: string,
  planning?: Partial<PlanningBootstrapPayload> | null
): ResolvedWorkerDaySchedule => {
  const dateObj = parseDateKey(dateKey);
  const dow = String(dateObj ? dateObj.getDay() : 1) as keyof WeeklyScheduleMatrix;
  const schedulesMap = new Map<WorkScheduleCode, WorkScheduleConfig>(
    (planning?.workSchedules?.length ? planning.workSchedules : DEFAULT_WORK_SCHEDULES).map(w => [w.code, w])
  );

  // 1) Vigencia individual más reciente aplicable a dateKey
  const activeAssignment =
    (planning?.assignments ?? [])
      .filter(a => a.workerId === worker.id && a.validFrom <= dateKey && (!a.validTo || a.validTo >= dateKey))
      .sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null;

  const baseSchedule: WorkScheduleCode =
    activeAssignment?.scheduleCode ?? worker.scheduleCode ?? workerShiftToScheduleCode(worker.shift);
  const baseShift: RotatingShiftCode | null =
    (activeAssignment ? activeAssignment.shiftCode : worker.rotatingShiftCode) ?? null;

  // 2) Feriado oficial chileno en dateKey
  const holiday = getOfficialHolidayInfo(dateKey, planning?.holidays);

  // 3) Excepciones por fecha (prioridad: trabajador > sección)
  const workerEx = (planning?.exceptions ?? []).find(
    e => e.scope === 'WORKER' && e.workerId === worker.id && e.dateKey === dateKey
  );
  const sectionEx = (planning?.exceptions ?? []).find(
    e => e.scope === 'SECTION' && e.sectionName?.toLowerCase() === worker.section.toLowerCase() && e.dateKey === dateKey
  );
  const exception = workerEx ?? sectionEx ?? null;

  // 4) Matriz semanal de sección y configuración de turno
  const secCfg: SectionScheduleConfig | undefined = (planning?.sectionSchedules ?? []).find(
    s => s.sectionName.toLowerCase() === worker.section.toLowerCase()
  );
  const effectiveMatrix = secCfg?.weeklyMatrix ?? getInitialSectionPreset(worker.section).weeklyMatrix;
  const effectiveHolidayPolicy = secCfg?.holidayPolicy ?? getInitialSectionPreset(worker.section).holidayPolicy;

  let enabledSchedules: WorkScheduleCode[] = [];
  let isWorkingDay = false;
  let sourceLabel = 'Programación de sección';
  let resolvedSchedule = baseSchedule;
  let resolvedShift = baseShift;

  if (exception) {
    sourceLabel = exception.scope === 'WORKER' ? 'Excepción individual' : 'Excepción de sección';
    isWorkingDay = exception.workStatus === 'WORKS';
    enabledSchedules = isWorkingDay
      ? (exception.allowedSchedules.length > 0 ? exception.allowedSchedules : [baseSchedule])
      : [];
    if (isWorkingDay && exception.allowedSchedules.length > 0 && !exception.allowedSchedules.includes(resolvedSchedule)) {
      resolvedSchedule = exception.allowedSchedules[0];
    }
    if (exception.shiftCode) resolvedShift = exception.shiftCode;
  } else if (holiday) {
    sourceLabel = holiday.irrenunciable ? 'Feriado irrenunciable (Ley 19.973)' : 'Feriado oficial de Chile';
    enabledSchedules = deriveHolidaySchedules(effectiveHolidayPolicy);
    isWorkingDay = enabledSchedules.length > 0;
  } else if (activeAssignment?.isException && activeAssignment.workingDays.length > 0) {
    sourceLabel = 'Asignación individual autorizada';
    isWorkingDay = activeAssignment.workingDays.includes(Number(dow));
    enabledSchedules = isWorkingDay ? [activeAssignment.scheduleCode] : [];
  } else {
    const dayCell = effectiveMatrix[dow];
    if (dayCell && !dayCell.isRestDay) {
      if (dayCell.morning) enabledSchedules.push('MANANA');
      if (dayCell.afternoon) enabledSchedules.push('TARDE');
      if (dayCell.night) enabledSchedules.push('NOCHE');
    }
    // Filtrar además por turnos habilitados en el maestro de jornadas
    enabledSchedules = enabledSchedules.filter(code => schedulesMap.get(code)?.enabled !== false);
    isWorkingDay = enabledSchedules.length > 0;

    if (resolvedShift && planning?.shiftConfigs?.length) {
      const shiftCfg = planning.shiftConfigs.find(
        c => c.sectionName.toLowerCase() === worker.section.toLowerCase() && c.shiftCode === resolvedShift && c.active
      );
      if (shiftCfg && shiftCfg.workingDays.length > 0) {
        sourceLabel = `Turno ${resolvedShift} · ${worker.section}`;
        isWorkingDay = shiftCfg.workingDays.includes(Number(dow)) && enabledSchedules.length > 0;
        if (shiftCfg.allowedSchedules.length > 0) {
          enabledSchedules = enabledSchedules.filter(c => shiftCfg.allowedSchedules.includes(c));
          isWorkingDay = isWorkingDay && enabledSchedules.length > 0;
        }
      }
    }
  }

  const ws = schedulesMap.get(resolvedSchedule) ?? DEFAULT_WORK_SCHEDULES[0];
  const scheduledHours = isWorkingDay ? Math.round((ws.durationMinutes / 60) * 100) / 100 : 0;
  const crossesMidnight = ws.crossesMidnight;
  const endDateKey = crossesMidnight && dateObj ? formatDateKey(addDays(dateObj, 1)) : dateKey;
  const scheduleWindowText = crossesMidnight
    ? `${ws.startTime} → ${ws.endTime} (+1 día)`
    : `${ws.startTime} → ${ws.endTime}`;

  const legalWarning = holiday?.irrenunciable
    ? `Feriado irrenunciable: "${holiday.name}" (Ley N° 19.973). La actividad laboral requiere causal legal de excepción (Art. 38 Código del Trabajo).`
    : null;

  return {
    dateKey,
    isWorkingDay,
    isRestDay: !isWorkingDay,
    holiday,
    exception,
    assignment: activeAssignment,
    enabledSchedules,
    effectiveSchedule: resolvedSchedule,
    effectiveShift: resolvedShift,
    scheduledHours,
    crossesMidnight,
    scheduleWindowText,
    startTime: ws.startTime,
    endTime: ws.endTime,
    endDateKey,
    sourceLabel,
    legalWarning,
  };
};
