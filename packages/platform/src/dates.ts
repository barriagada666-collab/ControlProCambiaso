/** Utilidades de fechas en formato ISO corto (YYYY-MM-DD), sin zonas horarias ambiguas. */

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

export const isDateKey = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const match = DATE_KEY.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  return (
    date.getFullYear() === Number(year) &&
    date.getMonth() === Number(month) - 1 &&
    date.getDate() === Number(day)
  );
};

export const parseDateKey = (key: string): Date | null => {
  if (!isDateKey(key)) return null;
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year!, month! - 1, day!);
};

export const formatDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Normaliza un valor DATE de PostgreSQL a YYYY-MM-DD.
 * Los drivers pueden devolver Date (medianoche UTC) o texto ISO.
 */
export const toDateKey = (value: Date | string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return match?.[1] ?? null;
  }
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const addDays = (key: string, days: number): string => {
  const date = parseDateKey(key);
  if (!date) throw new Error(`Fecha inválida: ${key}`);
  date.setDate(date.getDate() + days);
  return formatDateKey(date);
};

export const eachDate = (from: string, to: string): string[] => {
  const result: string[] = [];
  let current = from;
  const end = parseDateKey(to);
  if (!parseDateKey(from) || !end || from > to) return result;
  while (current <= to) {
    result.push(current);
    current = addDays(current, 1);
  }
  return result;
};

export const todayKey = (): string => formatDateKey(new Date());

export const firstDayOfMonth = (year: number, month: number): string =>
  `${year}-${String(month).padStart(2, '0')}-01`;

export const lastDayOfMonth = (year: number, month: number): string =>
  formatDateKey(new Date(year, month, 0));

/** Minutos entre dos horas HH:mm (puede cruzar medianoche). */
export const minutesBetween = (start: string, end: string): number => {
  const parse = (value: string): number => {
    const [hours, minutes] = value.split(':').map(Number);
    return (hours ?? 0) * 60 + (minutes ?? 0);
  };
  const diff = parse(end) - parse(start);
  return diff < 0 ? diff + 24 * 60 : diff;
};
