import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildXlsxBytes } from './excelExportService';

describe('excelExportService', () => {
  it('genera libro XLSX multi-hoja válido con anchos de columna, paneles congelados y estilos por código', () => {
    const bytes = buildXlsxBytes([
      {
        name: 'Gantt 2026-11',
        headers: ['Trabajador', '01 Dom', '02 Lun', '03 Mar', '04 Mié'],
        rows: [
          ['Aldo Recabarren', 'LIB', 'P', 'AS', 'LIC'],
          ['Totales diarios (Pres. / Aus.)', '0/0', '1/0', '0/1', '0/0'],
        ],
        freezeTopRow: true,
        freezeCols: 1,
        colorAttendanceCells: true,
      },
      {
        name: 'Resumen por Sección',
        headers: ['Sección', 'Trabajadores'],
        rows: [['Extrusión', 29]],
        freezeTopRow: true,
      },
    ]);

    const files = unzipSync(bytes);
    expect(Object.keys(files)).toContain('xl/styles.xml');
    expect(Object.keys(files)).toContain('xl/worksheets/sheet1.xml');
    expect(Object.keys(files)).toContain('xl/worksheets/sheet2.xml');

    const sheet1 = strFromU8(files['xl/worksheets/sheet1.xml']);
    const styles = strFromU8(files['xl/styles.xml']);
    expect(sheet1).toContain('<cols>');
    expect(sheet1).toContain('state="frozen"');
    expect(sheet1).toContain('Aldo Recabarren');
    expect(sheet1).toContain('s="4"'); // LIB
    expect(sheet1).toContain('s="2"'); // P
    expect(sheet1).toContain('s="3"'); // AS
    expect(sheet1).toContain('s="5"'); // LIC
    expect(sheet1).toContain('s="9"'); // fila totales
    expect(styles).toContain('FF082840');
  });

  it('soporta fórmulas dinámicas, nombres de hojas >31 chars duplicados, sanea XML y cumple meta de rendimiento', () => {
    const bytes = buildXlsxBytes([
      {
        name: 'Sección Extrusión Turno Noche Muy Larga Uno',
        headers: ['Trabajador', 'Asistencias', 'Inasistencias', 'Porcentaje'],
        rows: [
          ['Ana', 20, 2, { formula: 'IF(B2+C2=0,0,B2/(B2+C2))', numFmt: 'pct' }],
          ['Totales', { formula: 'SUM(B2:B2)', numFmt: 'int' }, { formula: 'SUM(C2:C2)', numFmt: 'int' }, { formula: 'IF(B3+C3=0,0,B3/(B3+C3))', numFmt: 'pct' }],
        ],
      },
      {
        name: 'Sección Extrusión Turno Noche Muy Larga Dos',
        headers: ['Control\u0007\u0001XML'],
        rows: [['Texto\u0000Limpio']],
      },
      {
        name: 'Hoja Vacía',
        headers: [],
        rows: [],
      },
    ]);

    const files = unzipSync(bytes);
    const wb = strFromU8(files['xl/workbook.xml']);
    const sheet1 = strFromU8(files['xl/worksheets/sheet1.xml']);
    const sheet2 = strFromU8(files['xl/worksheets/sheet2.xml']);
    const sheet3 = strFromU8(files['xl/worksheets/sheet3.xml']);
    const styles = strFromU8(files['xl/styles.xml']);

    expect(wb).toContain('Sección Extrusión Turno Noche ');
    expect(styles).toContain('formatCode="0.0%"');
    expect(sheet1).toContain('<dimension ref="A1:D3"/>');
    expect(sheet1).toContain('<autoFilter ref="A1:D3"/>');
    expect(sheet1).toContain('<f>SUM(B2:B2)</f>');
    expect(sheet1).toContain('<f>IF(B2+C2=0,0,B2/(B2+C2))</f>');
    expect(sheet2).not.toContain('\u0007');
    expect(sheet2).not.toContain('\u0001');
    expect(sheet2).toContain('TextoLimpio');
    expect(sheet3).toContain('<dimension ref="A1:A1"/>');

    // Benchmark 500 trabajadores x 31 días (15.500+ celdas con estilos de asistencia)
    const bigHeaders = ['Trabajador', ...Array.from({ length: 31 }, (_, i) => `D${i + 1}`), 'P'];
    const bigRows = Array.from({ length: 500 }, (_, wIdx) => [
      `Trabajador ${wIdx + 1}`,
      ...Array.from({ length: 31 }, (_, dIdx) => (dIdx % 7 === 6 ? 'LIB' : 'P')),
      26,
    ]);
    const t0 = performance.now();
    const bigBytes = buildXlsxBytes([
      {
        name: 'Benchmark 500x31',
        headers: bigHeaders,
        rows: bigRows,
        freezeTopRow: true,
        freezeCols: 1,
        colorAttendanceCells: true,
      },
    ]);
    const elapsedMs = performance.now() - t0;
    expect(bigBytes.byteLength).toBeGreaterThan(20000);
    expect(elapsedMs).toBeLessThan(2000);
  });
});
