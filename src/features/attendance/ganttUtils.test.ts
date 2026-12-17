import { describe, expect, it } from 'vitest';
import { AttendanceRecord, AttendanceStatus, Worker } from '../../types/domain';
import { groupWorkersBySection, resolveGanttMark } from './ganttUtils';

const record = (status: AttendanceStatus, comment?: string): AttendanceRecord => ({
  dateKey: '2026-12-10',
  status,
  comment,
  updatedAt: 1,
});

const worker = (overrides: Partial<Worker>): Worker => ({
  id: '1',
  name: 'Ana Pérez',
  rut: '12.345.678-5',
  section: 'Extrusión',
  jobTitle: '',
  hireDate: '2020-01-01',
  active: true,
  shift: 'Mañana',
  ...overrides,
});

describe('resolveGanttMark', () => {
  it('traduce cada estado al código oficial del catálogo central', () => {
    expect(resolveGanttMark(record(AttendanceStatus.ABSENT))).toBe('AS');
    expect(resolveGanttMark(record(AttendanceStatus.ABSENT, 'avisó'))).toBe('AC');
    expect(resolveGanttMark(record(AttendanceStatus.LIB))).toBe('LIB');
    expect(resolveGanttMark(record(AttendanceStatus.LICENSE))).toBe('LIC');
    expect(resolveGanttMark(record(AttendanceStatus.VACATION))).toBe('VAC');
    expect(resolveGanttMark(record(AttendanceStatus.PERMIT))).toBe('PE');
    expect(resolveGanttMark(record(AttendanceStatus.LATE))).toBe('AT');
    expect(resolveGanttMark(record(AttendanceStatus.PRESENT, 'salió antes'))).toBe('PP');
    expect(resolveGanttMark(record(AttendanceStatus.PRESENT))).toBe('P');
    expect(resolveGanttMark(record(AttendanceStatus.PC))).toBe('PC');
  });

  it('normaliza variantes históricas L/C, L -> LIC y V, VA -> VAC', () => {
    expect(resolveGanttMark({ ...record(AttendanceStatus.LICENSE), typeCode: 'L/C' })).toBe('LIC');
    expect(resolveGanttMark({ ...record(AttendanceStatus.LICENSE), typeCode: 'L' })).toBe('LIC');
    expect(resolveGanttMark({ ...record(AttendanceStatus.VACATION), typeCode: 'V' })).toBe('VAC');
    expect(resolveGanttMark({ ...record(AttendanceStatus.VACATION), typeCode: 'VA' })).toBe('VAC');
  });

  it('devuelve null sin registro', () => {
    expect(resolveGanttMark(undefined)).toBeNull();
    expect(resolveGanttMark(null)).toBeNull();
  });
});

describe('groupWorkersBySection', () => {
  const workers = [
    worker({ id: '1', name: 'Zoe', section: 'Sellado' }),
    worker({ id: '2', name: 'Ana', section: 'Extrusión' }),
    worker({ id: '3', name: 'Beto', section: 'Extrusión' }),
    worker({ id: '4', name: 'Inactivo', section: 'Extrusión', active: false }),
    worker({ id: '5', name: 'Sin área', section: '' }),
  ];

  it('agrupa activos por sección, ordena y excluye inactivos', () => {
    const groups = groupWorkersBySection(workers);
    expect(groups.map(g => g.section)).toEqual(['Extrusión', 'Sellado', 'Sin sección']);
    expect(groups[0].workers.map(w => w.name)).toEqual(['Ana', 'Beto']);
    expect(groups[1].workers.map(w => w.name)).toEqual(['Zoe']);
  });

  it('permite filtrar una sección', () => {
    const groups = groupWorkersBySection(workers, 'Extrusión');
    expect(groups).toHaveLength(1);
    expect(groups[0].workers).toHaveLength(2);
  });
});
