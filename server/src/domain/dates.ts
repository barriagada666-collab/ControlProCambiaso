/** Utilidades de fecha del servidor (claves YYYY-MM-DD, sin zona horaria). */

export const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const MIN_DATE_KEY = '1900-01-01';

export const isValidDateKey = (value: string): boolean => {
  if (!DATE_KEY_REGEX.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || year > 2050) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

export const todayKey = (timeZone = process.env.APP_TIMEZONE || 'America/Santiago'): string => {
  try {
    // 'en-CA' formatea directamente en ISO YYYY-MM-DD según la zona horaria indicada.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }
};
