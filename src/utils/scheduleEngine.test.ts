import { describe, expect, it } from 'vitest';
import {
  calculateScheduleDuration,
  getInitialSectionPreset,
  isForbiddenShiftValue,
  resolveWorkerDaySchedule,
  ROTATING_SHIFT_CODES,
  validateSectionMatrixContradictions,
} from './scheduleEngine';
import type { Worker } from '../types/domain';

describe('scheduleEngine', () => {
  it('restringe turnos rotativos exclusivamente a A, B, C y D y bloquea TOD', () => {
    expect(ROTATING_SHIFT_CODES).toEqual(['A', 'B', 'C', 'D']);
    expect(isForbiddenShiftValue('TOD')).toBe(true);
    expect(isForbiddenShiftValue('tod')).toBe(true);
    expect(isForbiddenShiftValue('A')).toBe(false);
  });

  it('genera presets iniciales correctos para Sellado, Extrusión, Alusa y Bodega', () => {
    const sellado = getInitialSectionPreset('Sellado').weeklyMatrix;
    expect(sellado['1']).toEqual({ morning: true, afternoon: true, night: false, isRestDay: false });
    expect(sellado['6']).toEqual({ morning: true, afternoon: true, night: false, isRestDay: false });
    expect(sellado['0'].isRestDay).toBe(true);

    const extrusion = getInitialSectionPreset('Extrusión').weeklyMatrix;
    expect(extrusion['1']).toEqual({ morning: true, afternoon: true, night: true, isRestDay: false });
    expect(extrusion['0'].isRestDay).toBe(true);

    const alusa = getInitialSectionPreset('Alusa').weeklyMatrix;
    expect(alusa['1']).toEqual({ morning: true, afternoon: false, night: false, isRestDay: false });
    expect(alusa['6'].isRestDay).toBe(true);
    expect(alusa['0'].isRestDay).toBe(true);

    const bodega = getInitialSectionPreset('Bodega').weeklyMatrix;
    expect(bodega['5']).toEqual({ morning: true, afternoon: false, night: false, isRestDay: false });
    expect(bodega['6'].isRestDay).toBe(true);
  });

  it('calcula correctamente cruce de medianoche en jornada nocturna 23:00–07:00', () => {
    const night = calculateScheduleDuration('23:00', '07:00');
    expect(night).toEqual({ durationMinutes: 480, crossesMidnight: true });

    const morning = calculateScheduleDuration('07:00', '15:00');
    expect(morning).toEqual({ durationMinutes: 480, crossesMidnight: false });

    const worker: Worker = {
      id: 'w-noche',
      name: 'Pedro Noche',
      rut: '11.111.111-1',
      section: 'Extrusión',
      jobTitle: 'Op',
      hireDate: '2023-01-01',
      active: true,
      shift: 'Noche',
      scheduleCode: 'NOCHE',
      rotatingShiftCode: 'C',
    };
    const resolved = resolveWorkerDaySchedule(worker, '2026-11-02');
    expect(resolved.crossesMidnight).toBe(true);
    expect(resolved.scheduledHours).toBe(8);
    expect(resolved.endDateKey).toBe('2026-11-03');
    expect(resolved.startTime).toBe('23:00');
    expect(resolved.endTime).toBe('07:00');
    expect(resolved.dateKey).toBe('2026-11-02');
  });

  it('detecta contradicciones en la matriz semanal', () => {
    const matrix = getInitialSectionPreset('Alusa').weeklyMatrix;
    matrix['0'] = { morning: true, afternoon: false, night: false, isRestDay: true };
    const warnings = validateSectionMatrixContradictions(matrix);
    expect(warnings.some(w => w.includes('Domingo'))).toBe(true);
  });
});
