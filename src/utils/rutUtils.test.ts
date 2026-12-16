import { describe, expect, it } from 'vitest';
import { calculateDv, cleanRut, formatRut, getRutError, validateRut } from './rutUtils';

describe('rutUtils', () => {
  it('limpia el RUT dejando solo dígitos y DV', () => {
    expect(cleanRut('12.345.678-5')).toBe('123456785');
    expect(cleanRut(' 9.876.543-k ')).toBe('9876543K');
    expect(cleanRut('')).toBe('');
  });

  it('formatea con puntos y guion', () => {
    expect(formatRut('123456785')).toBe('12.345.678-5');
    expect(formatRut('98765432K')).toBe('98.765.432-K');
  });

  it('calcula el dígito verificador', () => {
    expect(calculateDv('12345678')).toBe('5');
    expect(calculateDv('30686957')).toBe('4');
  });

  it('valida RUT correctos y rechaza incorrectos o todo ceros', () => {
    expect(validateRut('12.345.678-5')).toBe(true);
    expect(validateRut('30.686.957-4')).toBe(true);
    expect(validateRut('12.345.678-9')).toBe(false);
    expect(validateRut('00.000.000-0')).toBe(false);
    expect(validateRut('')).toBe(false);
    expect(validateRut('abc')).toBe(false);
  });

  it('entrega mensajes de error claros', () => {
    expect(getRutError('')).toBeTruthy();
    expect(getRutError('12.345.678-9')).toBeTruthy();
    expect(getRutError('12.345.678-5')).toBeNull();
  });
});
