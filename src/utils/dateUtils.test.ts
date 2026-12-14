import { describe, expect, it } from 'vitest';
import { addDays, formatDateKey, getLast7Days, isWeekend, parseDateKey, validateYearRange } from './dateUtils';

describe('dateUtils', () => {
  it('formatea fechas en local', () => {
    expect(formatDateKey(new Date(2026, 11, 14))).toBe('2026-12-14');
    expect(formatDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('parsea claves de fecha como fecha local (no UTC)', () => {
    const monday = parseDateKey('2026-12-14');
    expect(monday).not.toBeNull();
    expect(monday?.getDay()).toBe(1); // lunes
    expect(monday?.getHours()).toBe(0);
  });

  it('rechaza fechas imposibles o mal formadas', () => {
    expect(parseDateKey('2026-02-31')).toBeNull();
    expect(parseDateKey('2026-13-01')).toBeNull();
    expect(parseDateKey('14/12/2026')).toBeNull();
    expect(parseDateKey('')).toBeNull();
  });

  it('detecta fin de semana sin desfase de zona horaria', () => {
    expect(isWeekend(new Date(2026, 11, 13))).toBe(true); // domingo
    expect(isWeekend(new Date(2026, 11, 12))).toBe(true); // sábado
    expect(isWeekend(new Date(2026, 11, 14))).toBe(false); // lunes
  });

  it('valida el rango de años soportado', () => {
    expect(validateYearRange(new Date(1899, 5, 1))).toBe(false);
    expect(validateYearRange(new Date(1900, 0, 1))).toBe(true);
    expect(validateYearRange(new Date(2050, 11, 31))).toBe(true);
    expect(validateYearRange(new Date(2051, 0, 1))).toBe(false);
    expect(validateYearRange(new Date('inválida'))).toBe(false);
  });

  it('suma días sin mutar la fecha original', () => {
    const original = new Date(2026, 0, 31);
    const next = addDays(original, 1);
    expect(formatDateKey(original)).toBe('2026-01-31');
    expect(formatDateKey(next)).toBe('2026-02-01');
  });

  it('entrega los últimos 7 días en orden', () => {
    const days = getLast7Days();
    expect(days).toHaveLength(7);
    expect(formatDateKey(days[6])).toBe(formatDateKey(new Date()));
  });
});
