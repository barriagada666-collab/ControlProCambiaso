import { isDateHoliday } from './holidaysUtils';

/**
 * Fecha local → clave YYYY-MM-DD.
 * Se usa la fecha local a propósito: el día de la semana depende de la zona horaria
 * del usuario y no de UTC.
 */
export const formatDateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Clave YYYY-MM-DD → Date local (00:00). Devuelve null si la clave no es válida.
 * Evita `new Date('YYYY-MM-DD')`, que crea medianoche UTC y cambia de día en
 * zonas con offset negativo (Chile), rompiendo el cálculo de fin de semana.
 */
export const parseDateKey = (key: string): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
};

export const isValidDateKey = (key: string): boolean => parseDateKey(key) !== null;

/** Suma días sin mutar la fecha original. */
export const addDays = (date: Date, days: number): Date => {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
};

export const isWeekend = (date: Date): boolean => {
  const day = date.getDay();
  return day === 0 || day === 6;
};

export const isHoliday = (dateKey: string): boolean => {
  return isDateHoliday(dateKey);
};

export const isWorkDay = (date: Date): boolean => {
  const key = formatDateKey(date);
  return !isWeekend(date) && !isHoliday(key);
};

export const validateYearRange = (date: Date): boolean => {
  if (Number.isNaN(date.getTime())) return false;
  const year = date.getFullYear();
  return year >= 1900 && year <= 2050;
};

export const getEffectiveWorkDaysInMonth = (year: number, month: number): number => {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  let workDays = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    if (isWorkDay(new Date(year, month, d))) workDays++;
  }
  return workDays;
};

export const getLast7Days = (): Date[] => {
  const today = new Date();
  return Array.from({ length: 7 }, (_, i) => addDays(today, -(6 - i)));
};
