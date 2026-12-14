import { describe, expect, it } from 'vitest';
import { getChileanHolidays, isDateHoliday } from './holidaysUtils';

describe('holidaysUtils', () => {
  it('calcula feriados fijos y móviles', () => {
    const holidays = getChileanHolidays(2026);
    expect(holidays).toContain('2026-01-01');
    expect(holidays).toContain('2026-09-18');
    expect(holidays).toContain('2026-09-19');
    expect(holidays).toContain('2026-12-25');
    // Pascua 2026 = 5 de abril → Viernes Santo 3 y Sábado Santo 4
    expect(holidays).toContain('2026-04-03');
    expect(holidays).toContain('2026-04-04');
  });

  it('identifica una fecha feriada', () => {
    expect(isDateHoliday('2026-12-25')).toBe(true);
    expect(isDateHoliday('2026-12-14')).toBe(false);
    expect(isDateHoliday('hola')).toBe(false);
    expect(isDateHoliday('1800-01-01')).toBe(false);
  });

  it('cachea sin exponer el arreglo interno', () => {
    const first = getChileanHolidays(2026);
    first.push('2026-02-02');
    expect(getChileanHolidays(2026)).not.toContain('2026-02-02');
  });

  it('no genera feriados fuera del rango soportado', () => {
    expect(getChileanHolidays(1800)).toEqual([]);
    expect(getChileanHolidays(2051)).toEqual([]);
  });
});
