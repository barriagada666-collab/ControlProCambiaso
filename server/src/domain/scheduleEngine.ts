export const WORK_SCHEDULE_CODES = ['MANANA', 'TARDE', 'NOCHE'] as const;
export type WorkScheduleCode = (typeof WORK_SCHEDULE_CODES)[number];

export const ROTATING_SHIFT_CODES = ['A', 'B', 'C', 'D'] as const;
export type RotatingShiftCode = (typeof ROTATING_SHIFT_CODES)[number];

export const LEGACY_FORBIDDEN_SHIFT_CODES = new Set(['TOD', 'TURNO_TOD']);

export type DayOfWeekKey = '0' | '1' | '2' | '3' | '4' | '5' | '6';

export interface DayScheduleMatrixCell {
  morning: boolean;
  afternoon: boolean;
  night: boolean;
  isRestDay: boolean;
}

export type WeeklyScheduleMatrix = Record<DayOfWeekKey, DayScheduleMatrixCell>;

export type HolidayWorkMode =
  | 'NO_WORK'
  | 'WORK_ALL'
  | 'MORNING_ONLY'
  | 'MORNING_AFTERNOON'
  | 'ALL_SHIFTS'
  | 'CUSTOM';

export interface SectionHolidayPolicy {
  mode: HolidayWorkMode;
  morning: boolean;
  afternoon: boolean;
  night: boolean;
  customNote?: string;
}

export interface WorkScheduleSeed {
  code: WorkScheduleCode;
  name: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  crossesMidnight: boolean;
  enabled: boolean;
  color: string;
  validFrom: string | null;
  validTo: string | null;
}

export const SCHEDULE_CODE_TO_WORKER_SHIFT: Record<WorkScheduleCode, 'Mañana' | 'Tarde' | 'Noche'> = {
  MANANA: 'Mañana',
  TARDE: 'Tarde',
  NOCHE: 'Noche',
};

export const WORKER_SHIFT_TO_SCHEDULE_CODE: Record<string, WorkScheduleCode> = {
  mañana: 'MANANA',
  manana: 'MANANA',
  tarde: 'TARDE',
  noche: 'NOCHE',
  MANANA: 'MANANA',
  TARDE: 'TARDE',
  NOCHE: 'NOCHE',
};

const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Calcula minutos programados entre inicio y término soportando cruce de medianoche (ej. 23:00 → 07:00 = 480 min). */
export const calculateScheduleDuration = (
  startTime: string,
  endTime: string
): { durationMinutes: number; crossesMidnight: boolean } => {
  const m1 = TIME_HH_MM_REGEX.exec(startTime.trim());
  const m2 = TIME_HH_MM_REGEX.exec(endTime.trim());
  if (!m1 || !m2) {
    throw new Error('Horario inválido: usa formato HH:mm (00:00 a 23:59).');
  }
  const startMin = Number(m1[1]) * 60 + Number(m1[2]);
  const endMin = Number(m2[1]) * 60 + Number(m2[2]);
  if (endMin > startMin) {
    return { durationMinutes: endMin - startMin, crossesMidnight: false };
  }
  if (endMin < startMin) {
    return { durationMinutes: 24 * 60 - startMin + endMin, crossesMidnight: true };
  }
  return { durationMinutes: 24 * 60, crossesMidnight: true };
};

export const assertNotForbiddenShift = (rawShift?: string | null): void => {
  if (!rawShift) return;
  const norm = rawShift.trim().toUpperCase();
  if (LEGACY_FORBIDDEN_SHIFT_CODES.has(norm)) {
    throw new Error('El turno TOD está prohibido. Selecciona únicamente Turno A, B, C o D.');
  }
};

export const DEFAULT_WORK_SCHEDULES: WorkScheduleSeed[] = [
  {
    code: 'MANANA',
    name: 'Mañana',
    startTime: '07:00',
    endTime: '15:00',
    durationMinutes: 480,
    crossesMidnight: false,
    enabled: true,
    color: '#0ea5e9',
    validFrom: null,
    validTo: null,
  },
  {
    code: 'TARDE',
    name: 'Tarde',
    startTime: '15:00',
    endTime: '23:00',
    durationMinutes: 480,
    crossesMidnight: false,
    enabled: true,
    color: '#f59e0b',
    validFrom: null,
    validTo: null,
  },
  {
    code: 'NOCHE',
    name: 'Noche',
    startTime: '23:00',
    endTime: '07:00',
    durationMinutes: 480,
    crossesMidnight: true,
    enabled: true,
    color: '#4338ca',
    validFrom: null,
    validTo: null,
  },
];

const buildMatrix = (
  days: Record<number, { m: boolean; t: boolean; n: boolean; r: boolean }>
): WeeklyScheduleMatrix => ({
  '0': { morning: days[0].m, afternoon: days[0].t, night: days[0].n, isRestDay: days[0].r },
  '1': { morning: days[1].m, afternoon: days[1].t, night: days[1].n, isRestDay: days[1].r },
  '2': { morning: days[2].m, afternoon: days[2].t, night: days[2].n, isRestDay: days[2].r },
  '3': { morning: days[3].m, afternoon: days[3].t, night: days[3].n, isRestDay: days[3].r },
  '4': { morning: days[4].m, afternoon: days[4].t, night: days[4].n, isRestDay: days[4].r },
  '5': { morning: days[5].m, afternoon: days[5].t, night: days[5].n, isRestDay: days[5].r },
  '6': { morning: days[6].m, afternoon: days[6].t, night: days[6].n, isRestDay: days[6].r },
});

const normalizeSecKey = (name: string): string =>
  name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export const getInitialSectionSchedulePreset = (sectionName: string): {
  weeklyMatrix: WeeklyScheduleMatrix;
  holidayPolicy: SectionHolidayPolicy;
} => {
  const key = normalizeSecKey(sectionName);
  if (key === 'sellado') {
    return {
      weeklyMatrix: buildMatrix({
        1: { m: true, t: true, n: false, r: false },
        2: { m: true, t: true, n: false, r: false },
        3: { m: true, t: true, n: false, r: false },
        4: { m: true, t: true, n: false, r: false },
        5: { m: true, t: true, n: false, r: false },
        6: { m: true, t: true, n: false, r: false },
        0: { m: false, t: false, n: false, r: true },
      }),
      holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false },
    };
  }
  if (key === 'extrusion') {
    return {
      weeklyMatrix: buildMatrix({
        1: { m: true, t: true, n: true, r: false },
        2: { m: true, t: true, n: true, r: false },
        3: { m: true, t: true, n: true, r: false },
        4: { m: true, t: true, n: true, r: false },
        5: { m: true, t: true, n: true, r: false },
        6: { m: true, t: true, n: true, r: false },
        0: { m: false, t: false, n: false, r: true },
      }),
      holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false },
    };
  }
  if (key === 'alusa' || key === 'bodega') {
    return {
      weeklyMatrix: buildMatrix({
        1: { m: true, t: false, n: false, r: false },
        2: { m: true, t: false, n: false, r: false },
        3: { m: true, t: false, n: false, r: false },
        4: { m: true, t: false, n: false, r: false },
        5: { m: true, t: false, n: false, r: false },
        6: { m: false, t: false, n: false, r: true },
        0: { m: false, t: false, n: false, r: true },
      }),
      holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false },
    };
  }
  // Resto de secciones (ej. Recuperado, Mantenimiento o nuevas): L-V Mañana/Tarde por defecto, editable libremente
  return {
    weeklyMatrix: buildMatrix({
      1: { m: true, t: true, n: false, r: false },
      2: { m: true, t: true, n: false, r: false },
      3: { m: true, t: true, n: false, r: false },
      4: { m: true, t: true, n: false, r: false },
      5: { m: true, t: true, n: false, r: false },
      6: { m: false, t: false, n: false, r: true },
      0: { m: false, t: false, n: false, r: true },
    }),
    holidayPolicy: { mode: 'NO_WORK', morning: false, afternoon: false, night: false },
  };
};

const DAY_NAMES: Record<DayOfWeekKey, string> = {
  '1': 'Lunes',
  '2': 'Martes',
  '3': 'Miércoles',
  '4': 'Jueves',
  '5': 'Viernes',
  '6': 'Sábado',
  '0': 'Domingo',
};

export const detectMatrixContradictions = (matrix: WeeklyScheduleMatrix): string[] => {
  const warnings: string[] = [];
  (Object.keys(DAY_NAMES) as DayOfWeekKey[]).forEach(dayKey => {
    const cell = matrix[dayKey];
    if (!cell) return;
    const anyShift = cell.morning || cell.afternoon || cell.night;
    if (cell.isRestDay && anyShift) {
      warnings.push(`${DAY_NAMES[dayKey]} está marcado como descanso pero tiene jornadas habilitadas.`);
    } else if (!cell.isRestDay && !anyShift) {
      warnings.push(`${DAY_NAMES[dayKey]} figura como laboral pero no tiene ninguna jornada (Mañana/Tarde/Noche) activa.`);
    }
  });
  return warnings;
};
