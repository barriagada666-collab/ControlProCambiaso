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
});
