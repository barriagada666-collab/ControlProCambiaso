import { describe, expect, it } from 'vitest';
import {
  classifyAttendanceRecord,
  getSelectableCatalogItems,
  normalizeOfficialCode,
  OFFICIAL_ATTENDANCE_CATALOG,
  OFFICIAL_ATTENDANCE_CODES,
  PE_INITIAL_REASONS,
  validateCodeWithSchedule,
} from './attendanceCatalog';
import { AttendanceStatus } from '../types/domain';
import { resolveWorkerDaySchedule } from '../utils/scheduleEngine';

describe('attendanceCatalog (núcleo centralizado)', () => {
  it('contiene los códigos oficiales y 3 motivos iniciales de PE', () => {
    expect([...OFFICIAL_ATTENDANCE_CODES]).toEqual(['AS', 'AC', 'LIB', 'LIC', 'P', 'PP', 'PE', 'VAC', 'AT', 'PC', 'A', 'C/P', 'C/T']);
    expect(OFFICIAL_ATTENDANCE_CATALOG).toHaveLength(13);
    expect(PE_INITIAL_REASONS).toEqual(['Matrimonio', 'Fallecimiento de familiar', 'Nacimiento de hijo o hija']);
  });

  it('normaliza variantes históricas L/C, L -> LIC y V, VA -> VAC preservando originalCode', () => {
    expect(normalizeOfficialCode('L/C')).toMatchObject({ officialCode: 'LIC', originalCode: 'L/C', normalizedFromVariant: true });
    expect(normalizeOfficialCode('L')).toMatchObject({ officialCode: 'LIC', originalCode: 'L', normalizedFromVariant: true });
    expect(normalizeOfficialCode('V')).toMatchObject({ officialCode: 'VAC', originalCode: 'V', normalizedFromVariant: true });
    expect(normalizeOfficialCode('VA')).toMatchObject({ officialCode: 'VAC', originalCode: 'VA', normalizedFromVariant: true });
    expect(normalizeOfficialCode('LIC')).toMatchObject({ officialCode: 'LIC', normalizedFromVariant: false });
  });

  it('mantiene A, C/P y C/T como categorías propias sin convertir a AS, PE ni P', () => {
    expect(normalizeOfficialCode('A')).toMatchObject({ officialCode: 'A', normalizedFromVariant: false });
    expect(normalizeOfficialCode('C/P')).toMatchObject({ officialCode: 'C/P', normalizedFromVariant: false });
    expect(normalizeOfficialCode('C/T')).toMatchObject({ officialCode: 'C/T', normalizedFromVariant: false });
    expect(normalizeOfficialCode('CP')).toBeNull();
    expect(normalizeOfficialCode('CT')).toBeNull();
    expect(normalizeOfficialCode('A/T')).toMatchObject({ officialCode: 'AT', normalizedFromVariant: true });
    expect(normalizeOfficialCode('P/P')).toMatchObject({ officialCode: 'PP', normalizedFromVariant: true });
  });

  it('excluye variantes históricas de los códigos seleccionables en nuevos registros', () => {
    const withHistorical = [
      ...OFFICIAL_ATTENDANCE_CATALOG,
      {
        ...OFFICIAL_ATTENDANCE_CATALOG[0],
        id: 'hist-lc',
        code: 'L/C',
        shortCode: 'L/C',
        isHistorical: true,
      },
    ];
    const selectable = getSelectableCatalogItems(withHistorical);
    expect(selectable.some(c => c.code === 'L/C')).toBe(false);
    expect(selectable).toHaveLength(13);
  });

  it('clasifica LIB, PE, VAC, LIC y PC sin contabilizarlos jamás como inasistencia', () => {
    const checks: Array<[AttendanceStatus, string, boolean, boolean]> = [
      [AttendanceStatus.ABSENT, 'AS', true, false],
      [AttendanceStatus.ABSENT, 'AC', true, false],
      [AttendanceStatus.LIB, 'LIB', false, false],
      [AttendanceStatus.LICENSE, 'LIC', false, false],
      [AttendanceStatus.PRESENT, 'P', false, true],
      [AttendanceStatus.PRESENT, 'PP', false, true],
      [AttendanceStatus.PERMIT, 'PE', false, false],
      [AttendanceStatus.VACATION, 'VAC', false, false],
      [AttendanceStatus.LATE, 'AT', false, true],
      [AttendanceStatus.PC, 'PC', false, false],
    ];

    for (const [status, typeCode, expAbs, expAtt] of checks) {
      const cls = classifyAttendanceRecord({ status, typeCode });
      expect(cls.code).toBe(typeCode);
      expect(cls.countsAsAbsence).toBe(expAbs);
      expect(cls.isAttendance).toBe(expAtt);
    }
  });

  it('advierte al registrar AS/AC en día libre programado o trabajo en feriado irrenunciable', () => {
    const worker = {
      id: 'w1',
      name: 'Juan',
      rut: '12.345.678-5',
      section: 'Alusa',
      jobTitle: 'Op',
      hireDate: '2022-01-01',
      active: true,
      shift: 'Mañana' as const,
    };
    const sundaySched = resolveWorkerDaySchedule(worker, '2026-11-08'); // Domingo = descanso en Alusa
    expect(sundaySched.isRestDay).toBe(true);
    const resRest = validateCodeWithSchedule('AS', sundaySched);
    expect(resRest.requiresExceptionAuth).toBe(true);
    expect(resRest.warnings[0]).toContain('día libre');

    const irrenunciable = resolveWorkerDaySchedule(worker, '2026-09-18'); // Fiestas Patrias Irrenunciable
    const resHol = validateCodeWithSchedule('P', irrenunciable);
    expect(resHol.warnings[0]).toContain('irrenunciable');
  });
});
