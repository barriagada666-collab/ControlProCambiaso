import { describe, expect, it } from 'vitest';
import { AttendanceStatus, Worker } from '../../types/domain';
import {
  NO_COLUMN, analyzeRows, buildImportComment, guessMapping, matchWorker, parseCsv,
  parseExcelDate, parseStatus, prepareSheet, suggestMode,
} from './importParser';

const worker = (overrides: Partial<Worker>): Worker => ({
  id: '1',
  name: 'Juan Pérez',
  rut: '12.345.678-5',
  section: 'Extrusión',
  jobTitle: '',
  hireDate: '2020-01-01',
  active: true,
  shift: 'Mañana',
  ...overrides,
});

const workers: Worker[] = [
  worker({ id: '1', name: 'Juan Pérez', rut: '12.345.678-5' }),
  worker({ id: '2', name: 'María José Soto', rut: '98.765.432-5' }),
];

describe('parseCsv', () => {
  it('detecta punto y coma y respeta comillas', () => {
    const csv = 'Nombre;RUT;Comentario\n"Pérez, Juan";12.345.678-5;"dice ""hola"""\n';
    expect(parseCsv(csv)).toEqual([
      ['Nombre', 'RUT', 'Comentario'],
      ['Pérez, Juan', '12.345.678-5', 'dice "hola"'],
    ]);
  });

  it('soporta tabulaciones y saltos CRLF', () => {
    expect(parseCsv('A\tB\r\n1\t2\r\n')).toEqual([['A', 'B'], ['1', '2']]);
  });
});

describe('prepareSheet', () => {
  it('salta títulos y encuentra la fila de encabezados', () => {
    const sheet = prepareSheet([
      ['LISTADO DE PERSONAL', '', ''],
      ['', '', ''],
      ['Nombre', 'RUT', 'Sección'],
      ['Juan Pérez', '12.345.678-5', 'Extrusión'],
    ]);
    // El índice es sobre las filas útiles (las vacías se descartan antes).
    expect(sheet.headerRowIndex).toBe(1);
    expect(sheet.headers).toEqual(['Nombre', 'RUT', 'Sección']);
    expect(sheet.rows).toHaveLength(1);
  });

  it('falla con archivos vacíos o solo encabezados', () => {
    expect(() => prepareSheet([])).toThrow();
    expect(() => prepareSheet([['Nombre', 'RUT']])).toThrow();
  });
});

describe('parseExcelDate', () => {
  it('interpreta dd/mm/aaaa (formato chileno)', () => {
    expect(parseExcelDate('10/12/2026')).toBe('2026-12-10');
    expect(parseExcelDate('1-2-2026')).toBe('2026-02-01');
  });

  it('interpreta ISO y fechas con texto en español', () => {
    expect(parseExcelDate('2026-12-10')).toBe('2026-12-10');
    expect(parseExcelDate('10 de diciembre de 2026')).toBe('2026-12-10');
    expect(parseExcelDate('10 dic 2026')).toBe('2026-12-10');
  });

  it('interpreta seriales de Excel (incluida la fracción horaria)', () => {
    expect(parseExcelDate(46361)).toBe('2026-12-05');
    expect(parseExcelDate(46360.999)).toBe('2026-12-05');
  });

  it('rechaza fechas imposibles', () => {
    expect(parseExcelDate('31/02/2026')).toBeNull();
    expect(parseExcelDate('')).toBeNull();
    expect(parseExcelDate('sin fecha')).toBeNull();
  });
});

describe('parseStatus', () => {
  it('reconoce sinónimos y códigos', () => {
    expect(parseStatus('Presente')).toBe(AttendanceStatus.PRESENT);
    expect(parseStatus('Licencia médica')).toBe(AttendanceStatus.LICENSE);
    expect(parseStatus('vacaciones')).toBe(AttendanceStatus.VACATION);
    expect(parseStatus('Permiso administrativo')).toBe(AttendanceStatus.PERMIT);
    expect(parseStatus('Atraso')).toBe(AttendanceStatus.LATE);
    expect(parseStatus('Ausente con aviso')).toBe(AttendanceStatus.ABSENT_WITH_NOTICE);
    expect(parseStatus('F')).toBe(AttendanceStatus.ABSENT);
    expect(parseStatus('X')).toBe(AttendanceStatus.PRESENT);
  });

  it('devuelve null para valores desconocidos', () => {
    expect(parseStatus('')).toBeNull();
    expect(parseStatus('otra cosa')).toBeNull();
  });

  it('reconoce los códigos de la carta Gantt', () => {
    expect(parseStatus('AS')).toBe(AttendanceStatus.ABSENT);
    expect(parseStatus('AC')).toBe(AttendanceStatus.ABSENT_WITH_NOTICE);
    expect(parseStatus('V')).toBe(AttendanceStatus.VACATION);
    expect(parseStatus('PP')).toBe(AttendanceStatus.PERMIT);
    expect(parseStatus('AT')).toBe(AttendanceStatus.LATE);
    expect(parseStatus('PE')).toBe(AttendanceStatus.PERMIT);
    expect(parseStatus('L')).toBe(AttendanceStatus.LICENSE);
    expect(parseStatus('LIB')).toBe(AttendanceStatus.FREE);
    expect(parseStatus('L/M')).toBe(AttendanceStatus.LICENSE);
    expect(parseStatus('C/P')).toBe(AttendanceStatus.PERMIT);
  });
});

describe('buildImportComment', () => {
  it('solo comenta cuando cambia el código Gantt o aporta contexto', () => {
    expect(buildImportComment(AttendanceStatus.PRESENT, 'PP')).toBeDefined();
    expect(buildImportComment(AttendanceStatus.PRESENT, 'Presente')).toBeUndefined();
    expect(buildImportComment(AttendanceStatus.ABSENT, 'AS')).toBeUndefined();
    expect(buildImportComment(AttendanceStatus.ABSENT, 'AC')).toBeDefined();
    expect(buildImportComment(AttendanceStatus.ABSENT, 'ausencia con aviso')).toBeDefined();
    expect(buildImportComment(AttendanceStatus.LICENSE, 'Licencia médica')).toBeDefined();
  });
});

describe('mapping', () => {
  it('detecta columnas por nombre', () => {
    const mapping = guessMapping(['Nombre Trabajador', 'RUT', 'Fecha', 'Tipo Ausencia', 'Área']);
    expect(mapping).toEqual({ name: 0, rut: 1, section: 4, date: 2, status: 3 });
  });

  it('sugiere modo asistencia solo con fecha y estado (o formato ancho)', () => {
    const base = { name: 0, rut: 1, section: NO_COLUMN, date: NO_COLUMN, status: NO_COLUMN };
    expect(suggestMode(base, ['Nombre', 'RUT'])).toBe('workers');
    expect(suggestMode({ ...base, date: 2 }, ['Nombre', 'RUT', 'Fecha'])).toBe('workers');
    expect(suggestMode({ ...base, date: 2, status: 3 }, ['Nombre', 'RUT', 'Fecha', 'Tipo'])).toBe('attendance');
    expect(suggestMode(base, ['Nombre', 'RUT', '01/12/2026', '02/12/2026'])).toBe('attendance');
  });
});

describe('matchWorker', () => {
  it('coincide por RUT, nombre exacto y tokens', () => {
    expect(matchWorker('12345678-5', '', workers)?.id).toBe('1');
    expect(matchWorker('', 'Juan Pérez', workers)?.id).toBe('1');
    expect(matchWorker('', 'Perez Juan', workers)?.id).toBe('1');
    expect(matchWorker('', 'Soto Maria Jose', workers)?.id).toBe('2');
    expect(matchWorker('', 'Pedro Silva', workers)).toBeUndefined();
  });
});

describe('analyzeRows', () => {
  it('valida la importación de trabajadores', () => {
    const headers = ['Nombre', 'RUT', 'Sección'];
    const rows = [
      ['Pedro Nuevo', '20.111.222-2', 'Mantenimiento'],
      ['Juan Pérez', '12.345.678-5', 'Extrusión'],
      ['Otro Pedro', '20.111.222-2', 'Sellado'],
      ['Mal RUT', '12.345.678-9', 'Sellado'],
    ];
    const result = analyzeRows({ headers, rows, mapping: guessMapping(headers), mode: 'workers', workers });
    expect(result.kind).toBe('workers');
    expect(result.valid).toBe(1);
    expect(result.error).toBe(3);
    if (result.kind === 'workers') {
      expect(result.rows[0].parsedWorker?.name).toBe('Pedro Nuevo');
      expect(result.rows[1].errors).toContain('RUT ya existe en la base');
      expect(result.rows[2].errors).toContain('RUT duplicado en el archivo');
      expect(result.rows[3].errors).toContain('RUT inválido');
    }
  });

  it('analiza asistencia en formato largo y detecta duplicados', () => {
    const headers = ['Nombre', 'RUT', 'Fecha', 'Tipo'];
    const rows = [
      ['Juan Pérez', '12.345.678-5', '10/12/2026', 'Presente'],
      ['Juan Pérez', '', '10/12/2026', 'Ausente'],
      ['María José Soto', '98.765.432-5', '11/12/2026', 'Licencia'],
      ['Desconocido', '99.999.999-9', '11/12/2026', 'Ausente'],
      ['Juan Pérez', '12.345.678-5', '31/02/2026', 'Presente'],
    ];
    const result = analyzeRows({ headers, rows, mapping: guessMapping(headers), mode: 'attendance', workers });
    expect(result.kind).toBe('attendance');
    expect(result.valid).toBe(2);
    expect(result.error).toBe(3);
    if (result.kind === 'attendance') {
      expect(result.rows[1].errors[0]).toContain('Duplicado');
      expect(result.rows[3].errors[0]).toContain('no encontrado');
      expect(result.rows[4].errors).toContain('Fecha inválida');
    }
  });

  it('analiza formato ancho (una columna por día)', () => {
    const headers = ['Nombre', 'RUT', '01/12/2026', '02/12/2026'];
    const rows = [
      ['Juan Pérez', '12.345.678-5', 'P', 'A'],
      ['María José Soto', '98.765.432-5', '', 'V'],
    ];
    const result = analyzeRows({ headers, rows, mapping: guessMapping(headers), mode: 'attendance', workers });
    expect(result.kind).toBe('attendance');
    expect(result.valid).toBe(3);
    if (result.kind === 'attendance') {
      expect(result.wideFormat).toBe(true);
      expect(result.rows.map(r => r.dateKey)).toEqual(['2026-12-01', '2026-12-02', '2026-12-02']);
    }
  });
});
