import { describe, expect, it } from 'vitest';
import { AttendanceData, AttendanceStatus, Worker } from '../types/domain';
import {
  calculateDailyOverview,
  calculateExecutiveSectionInsights,
  calculateTopLateWorkers,
  calculateWeeklyStats,
  countConsecutiveAbsences,
  formatMonthKeyLabel,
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

  it('calcula insights gerenciales por sección: mes crítico, desglose por tipo y rankings de ausencias/licencias', () => {
    const extWorkers: Worker[] = [
      worker({ id: 'e1', name: 'Jeremi Díaz', rut: '20476827-7', section: 'Extrusión' }),
      worker({ id: 'e2', name: 'Matías Garrido', rut: '20776676-7', section: 'Extrusión' }),
      worker({ id: 'e3', name: 'Gonzalo Durán', rut: '18268434-1', section: 'Extrusión' }),
      worker({ id: 's1', name: 'Carlos Zamora', rut: '19251958-6', section: 'Sellado' }),
    ];
    const data: AttendanceData = {
      e1: {
        '2026-10-10': { dateKey: '2026-10-10', status: AttendanceStatus.PRESENT, typeCode: 'P', updatedAt: 1 },
        '2026-11-21': { dateKey: '2026-11-21', status: AttendanceStatus.ABSENT, typeCode: 'AS', updatedAt: 1 },
        '2026-11-01': { dateKey: '2026-11-01', status: AttendanceStatus.LIB, typeCode: 'LIB', updatedAt: 1 },
      },
      e2: {
        '2026-11-02': { dateKey: '2026-11-02', status: AttendanceStatus.ABSENT, typeCode: 'AS', updatedAt: 1 },
        '2026-11-16': { dateKey: '2026-11-16', status: AttendanceStatus.ABSENT, typeCode: 'AC', updatedAt: 1 },
        '2026-11-05': { dateKey: '2026-11-05', status: AttendanceStatus.LATE, typeCode: 'AT', updatedAt: 1 },
      },
      e3: {
        '2026-11-11': { dateKey: '2026-11-11', status: AttendanceStatus.LICENSE, typeCode: 'LIC', updatedAt: 1 },
        '2026-11-12': { dateKey: '2026-11-12', status: AttendanceStatus.LICENSE, typeCode: 'LIC', updatedAt: 1 },
        '2026-11-13': { dateKey: '2026-11-13', status: AttendanceStatus.PERMIT, typeCode: 'PE', updatedAt: 1 },
      },
      s1: {
        '2026-10-14': { dateKey: '2026-10-14', status: AttendanceStatus.ABSENT, typeCode: 'AS', updatedAt: 1 },
      },
    };

    expect(formatMonthKeyLabel('2026-11')).toBe('Noviembre 2026');

    const insights = calculateExecutiveSectionInsights(extWorkers, data, 'ALL', '2026-11');
    expect(insights.worstAbsenceMonth?.monthKey).toBe('2026-11');
    expect(insights.worstAbsenceMonth?.totalAbsences).toBe(3);

    // LIB y PE nunca suman como inasistencia
    expect(insights.totals.totalAbsences).toBe(3);
    expect(insights.totals.asCount).toBe(2);
    expect(insights.totals.acCount).toBe(1);
    expect(insights.totals.licCount).toBe(2);
    expect(insights.totals.libCount).toBe(1);
    expect(insights.totals.peCount).toBe(1);
    expect(insights.totals.atCount).toBe(1);

    // Ranking de ausencias: Matías (2) > Jeremi (1)
    expect(insights.topAbsentWorkers[0].worker.name).toBe('Matías Garrido');
    expect(insights.topAbsentWorkers[0].totalAbsences).toBe(2);
    expect(insights.topAbsentWorkers[1].worker.name).toBe('Jeremi Díaz');

    // Ranking de licencias: Gonzalo (2)
    expect(insights.topLicenseWorkers).toHaveLength(1);
    expect(insights.topLicenseWorkers[0].worker.name).toBe('Gonzalo Durán');
    expect(insights.topLicenseWorkers[0].licCount).toBe(2);

    // Dotación filtrada vs total + desglose anual + ranking de atrasos del período
    const extWithInactive: Worker[] = [
      ...extWorkers,
      worker({ id: 'e4', name: 'Inactivo Extrusión', rut: '11.111.111-1', section: 'Extrusión', active: false }),
    ];
    const allInsights = calculateExecutiveSectionInsights(extWithInactive, data, 'ALL', '2026-11');
    expect(allInsights.totalWorkersAll).toBe(5);
    expect(allInsights.activeWorkersCount).toBe(4);
    const extrusionInsights = calculateExecutiveSectionInsights(extWithInactive, data, 'Extrusión', '2026-11');
    expect(extrusionInsights.totalWorkersAll).toBe(4);
    expect(extrusionInsights.activeWorkersCount).toBe(3);
    expect(insights.yearlyBreakdown.some(y => y.year === '2026' && y.atCount === 1)).toBe(true);
    expect(insights.topLateWorkersPeriod).toHaveLength(1);
    expect(insights.topLateWorkersPeriod[0].worker.name).toBe('Matías Garrido');
    expect(insights.topLateWorkersPeriod[0].lateCount).toBe(1);
  });
});
