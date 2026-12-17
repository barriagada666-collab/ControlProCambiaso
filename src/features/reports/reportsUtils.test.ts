import { describe, expect, it } from 'vitest';
import { DEFAULT_ATTENDANCE_CATALOG } from '../../config/appConfig';
import { AttendanceData, AttendanceStatus, Worker } from '../../types/domain';
import { DEFAULT_REPORT_FILTERS, computeReportAnalytics } from './reportsUtils';

const workers: Worker[] = [
  { id: '1', name: 'Ana Rojas', rut: '18.999.000-6', section: 'Sellado', department: 'Norte', jobTitle: 'Op', hireDate: '2022-01-01', active: true, shift: 'Mañana' },
  { id: '2', name: 'Carlos Díaz', rut: '15.666.777-3', section: 'Extrusión', department: 'Sur', jobTitle: 'Op', hireDate: '2022-01-01', active: true, shift: 'Tarde' },
];

const attendance: AttendanceData = {
  '1': {
    '2026-10-10': { dateKey: '2026-10-10', status: AttendanceStatus.PRESENT, typeCode: 'PRESENT', section: 'Sellado', updatedAt: 1, updatedBy: 'admin' },
    '2026-11-02': { dateKey: '2026-11-02', status: AttendanceStatus.ABSENT, typeCode: 'ABSENT', section: 'Sellado', updatedAt: 2, updatedBy: 'sup1' },
  },
  '2': {
    '2026-11-02': { dateKey: '2026-11-02', status: AttendanceStatus.LICENSE, typeCode: 'LICENSE', section: 'Extrusión', documentRef: 'IST-99', updatedAt: 3, updatedBy: 'admin' },
    '2026-11-03': { dateKey: '2026-11-03', status: AttendanceStatus.VACATION, typeCode: 'VACATION', section: 'Extrusión', updatedAt: 4, updatedBy: 'admin' },
  },
};

describe('reportsUtils', () => {
  it('calcula KPIs consolidados, evolución mensual y comparativa por sección', () => {
    const analytics = computeReportAnalytics(workers, attendance, DEFAULT_ATTENDANCE_CATALOG, DEFAULT_REPORT_FILTERS);
    expect(analytics.totalRecords).toBe(4);
    expect(analytics.totalAttendances).toBe(1);
    expect(analytics.totalAbsences).toBe(1);
    expect(analytics.totalLicenses).toBe(1);
    expect(analytics.totalVacations).toBe(1);
    expect(analytics.monthlyEvolution.map(m => m.month)).toEqual(['2026-10', '2026-11']);
    expect(analytics.sectionComparison.map(s => s.section).sort()).toEqual(['Extrusión', 'Sellado']);
    expect(analytics.topAbsentWorkers[0].name).toBe('Ana Rojas');
  });

  it('combina filtros por departamento, justificación, tipo y usuario registrador', () => {
    const filtered = computeReportAnalytics(workers, attendance, DEFAULT_ATTENDANCE_CATALOG, {
      ...DEFAULT_REPORT_FILTERS,
      department: 'Sur',
      justified: 'JUSTIFIED',
      updatedByQuery: 'admin',
    });
    expect(filtered.totalRecords).toBe(2);
    expect(filtered.rows.every(r => r.workerName === 'Carlos Díaz')).toBe(true);
  });

  it('separa AS/AC de LIB, PE, VAC, LIC y PC sin contaminar inasistencias ni tasas', () => {
    const richAttendance: AttendanceData = {
      '1': {
        '2026-11-02': { dateKey: '2026-11-02', status: AttendanceStatus.PRESENT, typeCode: 'P', section: 'Sellado', updatedAt: 1 },
        '2026-11-03': { dateKey: '2026-11-03', status: AttendanceStatus.PRESENT, typeCode: 'PP', section: 'Sellado', updatedAt: 1 },
        '2026-11-04': { dateKey: '2026-11-04', status: AttendanceStatus.ABSENT, typeCode: 'AS', section: 'Sellado', updatedAt: 1 },
        '2026-11-05': { dateKey: '2026-11-05', status: AttendanceStatus.ABSENT, typeCode: 'AC', section: 'Sellado', comment: 'Avisó', updatedAt: 1 },
        '2026-11-06': { dateKey: '2026-11-06', status: AttendanceStatus.LIB, typeCode: 'LIB', section: 'Sellado', updatedAt: 1 },
      },
      '2': {
        '2026-11-02': { dateKey: '2026-11-02', status: AttendanceStatus.PERMIT, typeCode: 'PE', reason: 'Matrimonio', section: 'Extrusión', updatedAt: 1 },
        '2026-11-03': { dateKey: '2026-11-03', status: AttendanceStatus.PC, typeCode: 'PC', section: 'Extrusión', updatedAt: 1 },
        '2026-11-04': { dateKey: '2026-11-04', status: AttendanceStatus.LATE, typeCode: 'AT', lateMinutes: 25, section: 'Extrusión', updatedAt: 1 },
        '2026-11-05': { dateKey: '2026-11-05', status: AttendanceStatus.LICENSE, typeCode: 'L/C', reason: 'Diagnóstico', section: 'Extrusión', updatedAt: 1 },
      },
    };
    const res = computeReportAnalytics(workers, richAttendance, DEFAULT_ATTENDANCE_CATALOG, DEFAULT_REPORT_FILTERS, null, { viewerRedaction: true });
    expect(res.totalPresentNormal).toBe(1);
    expect(res.totalPresentEarlyExit).toBe(1);
    expect(res.totalLates).toBe(1);
    expect(res.totalLateMinutes).toBe(25);
    expect(res.totalAttendances).toBe(3); // P + PP + AT
    expect(res.totalAbsencesUnnotified).toBe(1); // AS
    expect(res.totalAbsencesNotified).toBe(1); // AC
    expect(res.totalAbsences).toBe(2); // Solo AS + AC
    expect(res.totalRestLib).toBe(1);
    expect(res.totalPermits).toBe(1);
    expect(res.totalCompensatory).toBe(1);
    expect(res.totalLicenses).toBe(1);
    expect(res.evaluableRecords).toBe(7); // 9 totales - 1 LIB - 1 PC
    const licRow = res.rows.find(r => r.typeCode === 'LIC');
    expect(licRow?.reason).toBe('Detalle médico reservado');
  });
});
