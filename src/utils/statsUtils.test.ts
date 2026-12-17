import { describe, expect, it } from 'vitest';
import { AttendanceData, AttendanceStatus, Worker } from '../types/domain';
import {
  calculateDailyOverview,
  calculateTopLateWorkers,
  calculateWeeklyStats,
  countConsecutiveAbsences,
} from './statsUtils';
import { formatDateKey } from './dateUtils';

const worker = (overrides: Partial<Worker>): Worker => ({
  id: '1',
  name: 'Ana Pérez',
  rut: '12.345.678-5',
  section: 'Extrusión',
  jobTitle: 'Operadora',
  hireDate: '2020-01-01',
  active: true,
  shift: 'Mañana',
  ...overrides,
});

const workers: Worker[] = [
  worker({ id: '1', name: 'Ana', section: 'Extrusión' }),
  worker({ id: '2', name: 'Beto', section: 'Extrusión' }),
  worker({ id: '3', name: 'Carla', section: 'Sellado' }),
  worker({ id: '4', name: 'Inactivo', section: 'Sellado', active: false }),
];

const record = (dateKey: string, status: AttendanceStatus) => ({ dateKey, status, updatedAt: 1 });

describe('statsUtils', () => {
  it('calcula el resumen diario e ignora inactivos', () => {
    const attendance: AttendanceData = {
      '1': { '2026-12-14': record('2026-12-14', AttendanceStatus.PRESENT) },
      '2': { '2026-12-14': record('2026-12-14', AttendanceStatus.ABSENT) },
    };
    const result = calculateDailyOverview(workers, attendance, '2026-12-14');
    expect(result.stats.totalWorkers).toBe(3);
    expect(result.stats.presentCount).toBe(1);
    expect(result.stats.absentCount).toBe(1);
    expect(result.unmarkedCount).toBe(1);
    expect(result.unjustifiedAbsentCount).toBe(1);
    expect(result.punctualityRate).toBe(100);
    expect(result.stats.attendanceRate).toBe(33);
    expect(result.isDayWeekend).toBe(false); // lunes: regresión del bug UTC
    expect(result.criticalWorkers).toHaveLength(1);
  });

  it('detecta correctamente el fin de semana', () => {
    const sunday = calculateDailyOverview(workers, {}, '2026-12-13');
    expect(sunday.isDayWeekend).toBe(true);
    const monday = calculateDailyOverview(workers, {}, '2026-12-14');
    expect(monday.isDayWeekend).toBe(false);
  });

  it('filtra por sección', () => {
    const result = calculateDailyOverview(workers, {}, '2026-12-14', 'Sellado');
    expect(result.stats.totalWorkers).toBe(1);
    expect(result.sections).toHaveLength(1);
  });

  it('cuenta atrasos como presentes y los expone como críticos', () => {
    const attendance: AttendanceData = {
      '2': { '2026-12-14': record('2026-12-14', AttendanceStatus.LATE) },
    };
    const result = calculateDailyOverview(workers, attendance, '2026-12-14');
    expect(result.stats.presentCount).toBe(1);
    expect(result.stats.lateCount).toBe(1);
    expect(result.criticalWorkers[0]?.statusLabel).toBe('Atrasado');
  });

  it('excluye LIB, PE, VAC, LIC y PC del conteo de inasistencias', () => {
    const attendance: AttendanceData = {
      '1': { '2026-12-14': { dateKey: '2026-12-14', status: AttendanceStatus.LIB, typeCode: 'LIB', updatedAt: 1 } },
      '2': { '2026-12-14': { dateKey: '2026-12-14', status: AttendanceStatus.PERMIT, typeCode: 'PE', updatedAt: 1 } },
      '3': { '2026-12-14': { dateKey: '2026-12-14', status: AttendanceStatus.PC, typeCode: 'PC', updatedAt: 1 } },
    };
    const result = calculateDailyOverview(workers, attendance, '2026-12-14');
    expect(result.stats.absentCount).toBe(0);
    expect(result.unjustifiedAbsentCount).toBe(0);
    expect(result.restCount).toBe(1);
    expect(result.stats.workersOnLeave).toBe(1);
  });

  it('ordena los atrasos del mes actual', () => {
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const attendance: AttendanceData = {
      '1': { [key]: record(key, AttendanceStatus.LATE) },
      '2': { [key]: record(key, AttendanceStatus.LATE) },
    };
    const top = calculateTopLateWorkers(workers, attendance);
    expect(top).toHaveLength(2);
    expect(top[0].count).toBe(1);
  });

  it('genera 7 días semanales con claves locales válidas', () => {
    const days = calculateWeeklyStats(workers, {});
    expect(days).toHaveLength(7);
    days.forEach(day => {
      expect(day.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(day.label).not.toContain('Invalid');
      expect(day.rate).toBeGreaterThanOrEqual(0);
    });
    expect(days[6].date).toBe(formatDateKey(new Date()));
  });

  it('filtra tendencia semanal y top atrasos por sección', () => {
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const attendance: AttendanceData = {
      '1': { [key]: record(key, AttendanceStatus.LATE) },
      '3': { [key]: record(key, AttendanceStatus.LATE) },
    };
    const topExtrusion = calculateTopLateWorkers(workers, attendance, 'Extrusión');
    expect(topExtrusion).toHaveLength(1);
    expect(topExtrusion[0].worker.id).toBe('1');

    const weeklySellado = calculateWeeklyStats(workers, attendance, 'Sellado');
    expect(weeklySellado).toHaveLength(7);
  });

  it('calcula 0% en feriado si hay ausencias registradas en turno especial', () => {
    const attendance: AttendanceData = {
      '1': { '2026-12-25': record('2026-12-25', AttendanceStatus.ABSENT) },
    };
    const holidayWithAbsence = calculateDailyOverview(workers, attendance, '2026-12-25');
    expect(holidayWithAbsence.isDayHoliday).toBe(true);
    expect(holidayWithAbsence.stats.attendanceRate).toBe(0);
  });

  it('cuenta ausencias consecutivas saltando fines de semana y Fiestas Patrias', () => {
    // 2026-09-18 y 2026-09-19 son Fiestas Patrias; 2026-09-20 es domingo.
    // Días laborables previos: 2026-09-17 (jue) y 2026-09-16 (mié); siguiente: 2026-09-21 (lun).
    const records = {
      '2026-09-16': record('2026-09-16', AttendanceStatus.ABSENT),
      '2026-09-17': record('2026-09-17', AttendanceStatus.ABSENT),
    };
    expect(countConsecutiveAbsences(records, '2026-09-21', { assumeTargetAbsent: true })).toBe(3);
  });
});
