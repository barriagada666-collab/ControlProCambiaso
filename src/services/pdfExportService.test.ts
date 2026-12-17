import { describe, expect, it } from 'vitest';
import { generateGanttPdfBytes, generateGerencialPdfBytes } from './pdfExportService';

const decodePdfHeader = (bytes: Uint8Array): string =>
  new TextDecoder('ascii').decode(bytes.slice(0, 8));

describe('pdfExportService', () => {
  it('genera PDF Carta Gantt válido para 31 días saneando símbolos no-WinAnsi y totales', async () => {
    const t0 = performance.now();
    const dayHeaders = Array.from({ length: 31 }, (_, i) => `${String(i + 1).padStart(2, '0')}\nLu`);
    const bytes = await generateGanttPdfBytes({
      monthLabel: 'Enero 2026',
      monthPrefix: '2026-01',
      user: 'Administrador Demo',
      filterSummary: 'Sección: Extrusión — Todos los turnos',
      dayHeaders,
      rows: [
        {
          workerName: 'Aldo Recabarren ✓',
          rut: '12.447.981-9',
          section: 'Extrusión',
          dayCodes: Array.from({ length: 31 }, (_, idx) => (idx % 7 === 0 ? 'LIB' : idx === 25 ? '✓' : 'P')),
          presentCount: 26,
          lateCount: 1,
          absentCount: 0,
          libCount: 4,
          justifiedCount: 0,
        },
      ],
      dailyTotals: Array.from({ length: 31 }, (_, idx) => ({
        present: idx % 7 === 0 ? 0 : 1,
        incidents: idx === 25 ? 1 : 0,
      })),
    });
    const elapsedMs = performance.now() - t0;

    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBeGreaterThan(2000);
    expect(decodePdfHeader(bytes)).toBe('%PDF-1.3');
    expect(elapsedMs).toBeLessThan(3000);
  });

  it('genera PDF Carta Gantt con mensaje controlado cuando no hay trabajadores', async () => {
    const bytes = await generateGanttPdfBytes({
      monthLabel: 'Noviembre 2026',
      monthPrefix: '2026-11',
      user: 'Auditor',
      filterSummary: 'Sin resultados',
      dayHeaders: Array.from({ length: 30 }, (_, i) => `${i + 1}`),
      rows: [],
      dailyTotals: Array.from({ length: 30 }, () => ({ present: 0, incidents: 0 })),
    });
    expect(bytes.byteLength).toBeGreaterThan(1500);
    expect(decodePdfHeader(bytes)).toBe('%PDF-1.3');
  });

  it('genera PDF Informe Gerencial válido con títulos extensos, KPIs y modo vacío', async () => {
    const emptyBytes = await generateGerencialPdfBytes({
      title: 'Informe Gerencial Consolidado de Sección Extrusión y Sellado — Comparativa Multimeses Extendida 2026',
      subtitle: 'Filtros combinados activos | Horario continuo',
      user: 'Administrador ✓',
      kpis: [
        { label: 'Asist.', value: '95% (120)' },
        { label: 'Inasist.', value: '5% (6)' },
        { label: 'LIB', value: '30' },
        { label: 'LIC', value: '4' },
      ],
      rows: [],
    });
    expect(emptyBytes.byteLength).toBeGreaterThan(1500);
    expect(decodePdfHeader(emptyBytes)).toBe('%PDF-1.3');

    const populatedBytes = await generateGerencialPdfBytes({
      title: 'Informe Noviembre 2026',
      subtitle: 'Extrusión · 2 marcas',
      user: 'Administrador',
      kpis: [{ label: 'Asist.', value: '50% (1)' }],
      rows: [
        {
          dateKey: '2026-11-21',
          workerRut: '20.476.827-7',
          workerName: 'Jeremi Díaz ✓',
          section: 'Extrusión',
          code: 'AS',
          category: 'Inasistencia',
          scheduleLabel: 'Mañana T-A',
          typeName: 'Ausente sin aviso',
          reason: 'No se presentó',
          comment: 'Aviso supervisor — Turno 1 • Verificado',
          updatedBy: 'admin',
        },
      ],
    });
    expect(populatedBytes.byteLength).toBeGreaterThan(2000);
    expect(decodePdfHeader(populatedBytes)).toBe('%PDF-1.3');
  });
});
