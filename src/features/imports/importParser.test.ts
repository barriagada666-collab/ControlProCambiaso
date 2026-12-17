import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import readXlsxFile from 'read-excel-file/universal-single-thread';
import { AttendanceStatus, Worker } from '../../types/domain';
import {
  NO_COLUMN, analyzeRows, buildImportComment, decodeCsvBytes, detectPeriodHint,
  detectSectionHint, guessMapping, matchWorker, parseCsv, parseExcelDate, parseStatus,
  prepareSheet, revalidateRows, suggestMode,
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

  it('ignora delimitadores dentro de comillas al detectar el separador', () => {
    const csv = 'Nombre,RUT,Nota\n"Juan","12.345.678-5","a;b;c;d;e"\n';
    expect(parseCsv(csv)).toEqual([
      ['Nombre', 'RUT', 'Nota'],
      ['Juan', '12.345.678-5', 'a;b;c;d;e'],
    ]);
  });
});

describe('detectSectionHint', () => {
  it('identifica la sección desde el nombre de la hoja quitando ruido de período y "asistencia"', () => {
    expect(detectSectionHint([], 'Asistencia Extrusión Noviembre 2026')).toBe('Extrusión');
    expect(detectSectionHint([], 'Licencias Médicas')).toBe('Licencias Médicas');
  });

  it('usa títulos de la hoja cuando el nombre es genérico', () => {
    expect(detectSectionHint([['Sección Mantenimiento']], 'Hoja1')).toBe('Mantenimiento');
  });

  it('devuelve undefined si no hay evidencia suficiente para inferir el origen', () => {
    expect(detectSectionHint([['Planilla']], 'Hoja1')).toBeUndefined();
    expect(detectSectionHint([], undefined)).toBeUndefined();
  });
});

describe('prepareSheet', () => {
  it('salta títulos y encuentra la fila de encabezados', () => {    const sheet = prepareSheet([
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

  it('interpreta seriales de Excel (incluida la fracción horaria y texto 5 dígitos)', () => {
    expect(parseExcelDate(46361)).toBe('2026-12-05');
    expect(parseExcelDate('46361')).toBe('2026-12-05');
    expect(parseExcelDate(46360.999)).toBe('2026-12-05');
    expect(parseExcelDate('10-dic-2026')).toBe('2026-12-10');
  });

  it('rechaza fechas imposibles o formato MM-DD ambiguo inválido en DD-MM', () => {
    expect(parseExcelDate('31/02/2026')).toBeNull();
    expect(parseExcelDate('12-31-2026')).toBeNull();
    expect(parseExcelDate('')).toBeNull();
    expect(parseExcelDate('sin fecha')).toBeNull();
  });
});

describe('parseStatus', () => {
  it('reconoce sinónimos y códigos', () => {
    expect(parseStatus('Presente')).toBe('PRESENT');
    expect(parseStatus('No asistió')).toBe('ABSENT');
    expect(parseStatus('No se presentó')).toBe('ABSENT');
    expect(parseStatus('Presente con atraso')).toBe('LATE');
    expect(parseStatus('Presente con permiso')).toBe('PRESENT');
    expect(parseStatus('Licencia médica')).toBe('LICENSE');
    expect(parseStatus('vacaciones')).toBe('VACATION');
    expect(parseStatus('Permiso administrativo')).toBe('PERMIT');
    expect(parseStatus('Atraso')).toBe('LATE');
    expect(parseStatus('F')).toBe('ABSENT');
    expect(parseStatus('X')).toBe('PRESENT');
  });

  it('devuelve null para valores desconocidos', () => {
    expect(parseStatus('')).toBeNull();
    expect(parseStatus('otra cosa')).toBeNull();
  });

  it('reconoce los códigos oficiales centralizados y variantes históricas', () => {
    expect(parseStatus('AS')).toBe('ABSENT');
    expect(parseStatus('AC')).toBe('ABSENT');
    expect(parseStatus('LIB')).toBe('LIB');
    expect(parseStatus('L/C')).toBe('LICENSE');
    expect(parseStatus('L')).toBe('LICENSE');
    expect(parseStatus('P')).toBe('PRESENT');
    expect(parseStatus('PP')).toBe('PRESENT');
    expect(parseStatus('PE')).toBe('PERMIT');
    expect(parseStatus('V')).toBe('VACATION');
    expect(parseStatus('VA')).toBe('VACATION');
    expect(parseStatus('VAC')).toBe('VACATION');
    expect(parseStatus('AT')).toBe('LATE');
    expect(parseStatus('PC')).toBe('PC');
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
  it('coincide por RUT, nombre exacto y tokens sin ambigüedad', () => {
    expect(matchWorker('12345678-5', '', workers)?.id).toBe('1');
    expect(matchWorker('', 'Juan Pérez', workers)?.id).toBe('1');
    expect(matchWorker('', 'Perez Juan', workers)?.id).toBe('1');
    expect(matchWorker('', 'Soto Maria Jose', workers)?.id).toBe('2');
    expect(matchWorker('', 'Pedro Silva', workers)).toBeUndefined();
    // Si se entrega un RUT no registrado, no debe hacer falso positivo por nombre homónimo.
    expect(matchWorker('99.999.999-9', 'Juan Pérez', workers)).toBeUndefined();
    // Empate ambiguo de token único debe devolverse como no encontrado.
    const homonyms = [
      worker({ id: '1', name: 'Juan Pérez', rut: '12.345.678-5' }),
      worker({ id: '2', name: 'Ana Pérez', rut: '98.765.432-5' }),
    ];
    expect(matchWorker('', 'Pérez', homonyms)).toBeUndefined();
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

  it('decodifica CSV en UTF-8 y Windows-1252 (Excel español)', () => {
    const utf8 = new TextEncoder().encode('Nombre,Sección\nMaría Pérez,Extrusión').buffer;
    expect(decodeCsvBytes(utf8)).toContain('Extrusión');

    // "Extrusión" en Windows-1252: ó = 0xF3
    const win1252 = new Uint8Array([0x45, 0x78, 0x74, 0x72, 0x75, 0x73, 0x69, 0xF3, 0x6E]).buffer;
    expect(decodeCsvBytes(win1252)).toBe('Extrusión');
  });

  it('detecta período en título y soporta planillas anchas con días numéricos 1..5', () => {
    const matrix = [
      ['CONTROL DE ASISTENCIA DICIEMBRE 2026', '', '', '', '', '', ''],
      ['Nombre', 'RUT', '1', '2', '3', '4', '5'],
      ['Juan Pérez', '12.345.678-5', 'P', 'A', 'AT', 'L', 'V'],
    ];
    const sheet = prepareSheet(matrix);
    expect(sheet.periodHint).toEqual({ year: 2026, month: 12 });
    expect(detectPeriodHint([['Planilla 02/2026']])).toEqual({ year: 2026, month: 2 });
    const mapping = guessMapping(sheet.headers);
    expect(suggestMode(mapping, sheet.headers, sheet.periodHint)).toBe('attendance');
    const analysis = analyzeRows({
      headers: sheet.headers,
      rows: sheet.rows,
      mapping,
      mode: 'attendance',
      workers,
      headerRowIndex: sheet.headerRowIndex,
      periodHint: sheet.periodHint,
    });
    expect(analysis.valid).toBe(5);
    if (analysis.kind === 'attendance') {
      expect(analysis.rows.map(r => r.dateKey)).toEqual([
        '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05',
      ]);
    }
  });

  it('permite revalidar filas corregidas manualmente dentro de la app', () => {
    const headers = ['Nombre', 'RUT', 'Fecha', 'Tipo', 'Observación'];
    const rows = [['Juan Pérez', '99.999.999-9', '31/02/2026', 'Inventado', 'Llegó con certificado']];
    const initial = analyzeRows({ headers, rows, mapping: guessMapping(headers), mode: 'attendance', workers });
    expect(initial.error).toBe(1);
    expect(initial.valid).toBe(0);

    // El usuario edita la fila fallida en la interfaz: corrige RUT, fecha y estado.
    const edited = initial.rows.map(r =>
      r.kind === 'attendance'
        ? { ...r, rawRut: '12.345.678-5', rawDate: '2026-12-10', rawStatus: 'Licencia' }
        : r
    );
    const revalidated = revalidateRows(edited, 'attendance', workers);
    expect(revalidated.valid).toBe(1);
    expect(revalidated.error).toBe(0);
    if (revalidated.kind === 'attendance') {
      expect(revalidated.rows[0].workerId).toBe('1');
      expect(revalidated.rows[0].rawComment).toBe('Llegó con certificado');
    }
  });

  it('detecta NOMBRES + CODIGO con RUT, códigos extendidos (A/T, L/M, C/P, P/P, LIB) y conserva marcas de trabajadores nuevos', () => {
    const matrix = [
      ['ASISTENCIA SECCION EXTRUSION NOVIEMBRE 2026', '', '', '', '', '', ''],
      ['', 'Año 2026', 'Mes : NOVIEMBRE', '', '', '', ''],
      ['NOMBRES', 'CODIGO', 1, 2, 3, 4, 5],
      ['J VILCHES FLORES', '13856514-9', 'LIB', 'P', 'A/T', 'L/M', 'C/P'],
    ];
    const sheet = prepareSheet(matrix, 'EXTRUSION NOVIEMBRE 2026');
    expect(sheet.headerRowIndex).toBe(2);
    expect(sheet.periodHint).toEqual({ year: 2026, month: 11 });
    expect(sheet.sectionHint).toBe('Extrusion');

    const mapping = guessMapping(sheet.headers, sheet.rows);
    expect(mapping.name).toBe(0);
    expect(mapping.rut).toBe(1);
    expect(suggestMode(mapping, sheet.headers, sheet.periodHint)).toBe('attendance');

    // Sin trabajador aún creado: conserva las 5 marcas (incluido LIB oficial) para crear y revalidar.
    const initial = analyzeRows({
      headers: sheet.headers,
      rows: sheet.rows,
      mapping,
      mode: 'attendance',
      workers,
      headerRowIndex: sheet.headerRowIndex,
      periodHint: sheet.periodHint,
    });
    expect(initial.error).toBe(5);
    expect(initial.valid).toBe(0);

    const updatedWorkers = [...workers, worker({ id: '3', name: 'J VILCHES FLORES', rut: '13.856.514-9', section: 'Extrusion' })];
    const revalidated = revalidateRows(initial.rows, 'attendance', updatedWorkers);
    expect(revalidated.valid).toBe(5);
    expect(revalidated.error).toBe(0);
    if (revalidated.kind === 'attendance') {
      expect(revalidated.rows.map(r => r.parsedStatus)).toEqual([
        AttendanceStatus.LIB,
        AttendanceStatus.PRESENT,
        AttendanceStatus.LATE,
        AttendanceStatus.LICENSE,
        AttendanceStatus.PERMIT,
      ]);
      expect(revalidated.rows[3].typeCode).toBe('LIC');
      expect(revalidated.rows[3].originalCode).toBe('L/M');
    }
  });

  it('lee un libro .xlsx real mediante read-excel-file/universal-single-thread', async () => {
    const xlsxBytes = zipSync({
      '[Content_Types].xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '</Types>'
      ),
      '_rels/.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>'
      ),
      'xl/workbook.xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="SELLADO" sheetId="1" r:id="rId1"/></sheets>' +
        '</workbook>'
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>'
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        '<?xml version="1.0" encoding="UTF-8"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<sheetData>' +
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Nombre</t></is></c><c r="B1" t="inlineStr"><is><t>RUT</t></is></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Ana Díaz</t></is></c><c r="B2" t="inlineStr"><is><t>11.111.111-1</t></is></c></row>' +
        '</sheetData>' +
        '</worksheet>'
      ),
    });
    const sheets = await readXlsxFile(xlsxBytes);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].sheet).toBe('SELLADO');
    expect(sheets[0].data).toEqual([
      ['Nombre', 'RUT'],
      ['Ana Díaz', '11.111.111-1'],
    ]);
    expect(detectSectionHint([], sheets[0].sheet)).toBe('Sellado');
  });

  it('ignora columnas de resumen/porcentaje (ej. PORCENTAJE DE AUSENCIA = 0.032258...) para activar formato ancho 1..31', () => {
    const dayHeaders = Array.from({ length: 31 }, (_, i) => i + 1);
    const brianMarks = Array.from({ length: 31 }, (_, i) => (i === 4 ? 'AS' : ''));
    const carlosMarks = Array.from({ length: 31 }, () => '');
    const matrix = [
      ['', '', 'Año 2026', 'Mes : OCTUBRE', '', 'TOTAL AUSENCIAS', 'PORCENTAJE DE AUSENCIA'],
      ['filtro', 'Trabajador / Operador', 'RUT', ...dayHeaders, 'TOTAL AUSENCIAS', 'PORCENTAJE DE AUSENCIA'],
      [1, 'Juan Pérez', '12.345.678-5', ...brianMarks, 1, 0.03225806451612903],
      [0, 'María José Soto', '98.765.432-5', ...carlosMarks, 0, 0],
    ];
    const sheet = prepareSheet(matrix, 'SELLADO OCTUBRE 2026');
    expect(sheet.periodHint).toEqual({ year: 2026, month: 10 });
    const mapping = guessMapping(sheet.headers, sheet.rows);
    expect(mapping.name).toBe(1);
    expect(mapping.rut).toBe(2);
    expect(mapping.status).toBe(NO_COLUMN);
    expect(suggestMode(mapping, sheet.headers, sheet.periodHint)).toBe('attendance');

    const analysis = analyzeRows({
      headers: sheet.headers,
      rows: sheet.rows,
      mapping,
      mode: 'attendance',
      workers,
      headerRowIndex: sheet.headerRowIndex,
      periodHint: sheet.periodHint,
    });
    expect(analysis.kind).toBe('attendance');
    expect(analysis.wideFormat).toBe(true);
    expect(analysis.valid).toBe(1);
    if (analysis.kind === 'attendance') {
      expect(analysis.rows[0].dateKey).toBe('2026-10-05');
      expect(analysis.rows[0].parsedStatus).toBe(AttendanceStatus.ABSENT);
    }
  });
});
