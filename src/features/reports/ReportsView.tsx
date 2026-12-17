import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Toast } from '../../components/common/UiComponents';
import { useApp } from '../../context/AppContext';
import { getSelectableCatalogItems } from '../../domain/attendanceCatalog';
import { useToast } from '../../hooks/useToast';
import { downloadXlsxWorkbook, triggerBlobDownload } from '../../services/excelExportService';
import { generateGerencialPdfReport } from '../../services/pdfExportService';
import { recordExportAuditApi } from '../../services/apiClient';
import { AttendanceStatus, RotatingShiftCode, UserRole, WorkScheduleCode } from '../../types/domain';
import { formatDateKey } from '../../utils/dateUtils';
import { ROTATING_SHIFT_CODES } from '../../utils/scheduleEngine';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';
import {
  DEFAULT_REPORT_FILTERS,
  computeReportAnalytics,
  type ReportFilters,
} from './reportsUtils';

const MONTHS_ES = [
  { val: '01', label: 'Enero' }, { val: '02', label: 'Febrero' }, { val: '03', label: 'Marzo' },
  { val: '04', label: 'Abril' }, { val: '05', label: 'Mayo' }, { val: '06', label: 'Junio' },
  { val: '07', label: 'Julio' }, { val: '08', label: 'Agosto' }, { val: '09', label: 'Septiembre' },
  { val: '10', label: 'Octubre' }, { val: '11', label: 'Noviembre' }, { val: '12', label: 'Diciembre' },
];

const escapeCsv = (val: unknown): string => {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

export const ReportsView = () => {
  const { workers, attendance, sections, sectionItems, catalog, planning, user, authToken } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const [filters, setFilters] = useState<ReportFilters>(DEFAULT_REPORT_FILTERS);
  const [exportingPdf, setExportingPdf] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);

  const selectableCatalog = useMemo(() => getSelectableCatalogItems(catalog), [catalog]);

  const analytics = useMemo(
    () => computeReportAnalytics(workers, attendance, catalog, filters, planning, { viewerRedaction: user?.role === UserRole.VIEWER }),
    [workers, attendance, catalog, filters, planning, user?.role]
  );

  const availableYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    Object.values(attendance).forEach(recs => {
      Object.keys(recs).forEach(dk => years.add(dk.slice(0, 4)));
    });
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [attendance]);

  const availableDepartments = useMemo(
    () => [...new Set(workers.map(w => w.department?.trim() || 'Sin departamento'))].sort((a, b) => a.localeCompare(b, 'es')),
    [workers]
  );

  const updateFilter = <K extends keyof ReportFilters>(key: K, value: ReportFilters[K]) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  };

  const drillDownToDetails = (patch: Partial<ReportFilters>) => {
    setFilters(prev => ({ ...prev, ...patch }));
    detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const scopeTitle = useMemo(() => {
    if (filters.workerId) {
      const w = workers.find(x => x.id === filters.workerId);
      return `Informe Individual — ${w?.name ?? 'Trabajador'}`;
    }
    if (filters.section) return `Informe de Sección — ${filters.section}`;
    if (filters.year !== 'ALL' && filters.month !== 'ALL') return `Informe Mensual — ${filters.year}-${filters.month}`;
    if (filters.fromDate || filters.toDate) return `Informe Período — ${filters.fromDate || 'Inicio'} a ${filters.toDate || 'Hoy'}`;
    return 'Informe Gerencial Consolidado';
  }, [filters, workers]);

  const handleExportXlsx = () => {
    downloadXlsxWorkbook(`Informe_${formatDateKey(new Date())}.xlsx`, [
      {
        name: 'Resumen KPI',
        headers: ['Indicador', 'Valor'],
        rows: [
          ['Título', scopeTitle],
          ['Total Trabajadores (filtro)', analytics.totalWorkers],
          ['Trabajadores Activos', analytics.activeWorkers],
          ['Total Registros', analytics.totalRecords],
          ['Registros Evaluables (excluye LIB/PC)', analytics.evaluableRecords],
          ['Total Presentes (P normal)', analytics.totalPresentNormal],
          ['Presentes c/ retiro o permiso (PP)', analytics.totalPresentEarlyExit],
          ['Total Asistencias (P + PP + AT)', analytics.totalAttendances],
          ['Inasistencias sin aviso (AS)', analytics.totalAbsencesUnnotified],
          ['Inasistencias con aviso (AC)', analytics.totalAbsencesNotified],
          ['Total Inasistencias (AS + AC)', analytics.totalAbsences],
          ['Días Libres / Descanso (LIB — no es inasistencia)', analytics.totalRestLib],
          ['Licencias Médicas (LIC)', analytics.totalLicenses],
          ['Permisos Especiales (PE — no es inasistencia)', analytics.totalPermits],
          ['Vacaciones (VAC)', analytics.totalVacations],
          ['Atrasos (AT)', analytics.totalLates],
          ['Minutos Acumulados de Atraso', analytics.totalLateMinutes],
          ['Pactos Compensatorios (PC)', analytics.totalCompensatory],
          ['Trabajo en Feriados Oficiales', analytics.totalHolidayWork],
          ['Horas Programadas (hrs)', analytics.totalScheduledHours],
          ['Horas Registradas (hrs)', analytics.totalWorkedHours],
          ['Porcentaje Asistencia (%)', analytics.attendanceRate],
          ['Porcentaje Inasistencia (%)', analytics.absenceRate],
        ],
      },
      {
        name: 'Comparativa Secciones',
        headers: ['Sección', 'Trabajadores', 'Registros', 'Asistencias', 'Inasistencias', 'Atrasos', 'Licencias', 'Permisos', 'Vacaciones', '% Asist.', '% Aus.'],
        rows: analytics.sectionComparison.map(s => [
          s.section, s.workersCount, s.totalRecords, s.present, s.absences,
          s.lates, s.licenses, s.permits, s.vacations, s.attendanceRate, s.absenceRate,
        ]),
      },
      {
        name: 'Evolución Mensual',
        headers: ['Mes', 'Registros', 'Asistencias', 'Inasistencias', 'Atrasos', 'Licencias', 'Permisos', 'Vacaciones', '% Asist.', '% Aus.', 'Variación (pts)'],
        rows: analytics.monthlyEvolution.map(m => [
          m.month, m.total, m.present, m.absences, m.lates, m.licenses, m.permits, m.vacations,
          m.attendanceRate, m.absenceRate, m.deltaRate ?? '',
        ]),
      },
      {
        name: 'Detalle Registros',
        headers: ['Fecha', 'RUT', 'Trabajador', 'Sección', 'Departamento', 'Jornada', 'Turno', 'Código', 'Novedad', 'Categoría', 'Feriado', 'Hrs Prog.', 'Hrs Reg.', 'Atraso min', 'Motivo', 'Observaciones', 'Documento', 'Justificado', 'Responsable'],
        rows: analytics.rows.map(r => [
          r.dateKey, r.workerRut, r.workerName, r.section, r.department, r.scheduleLabel, r.rotatingShiftCode ? `Turno ${r.rotatingShiftCode}` : '-',
          r.shortCode, r.typeName, r.category, r.isHoliday ? r.holidayName : 'No', r.scheduledHours, r.workedHours, r.lateMinutes,
          r.reason, r.comment, r.documentRef, r.isJustified ? 'Sí' : 'No', r.updatedBy,
        ]),
      },
    ]);
    showToast('Excel (.xlsx) multi-hoja generado correctamente.', 'success');
    if (authToken) {
      void recordExportAuditApi(authToken, {
        format: 'XLSX',
        module: 'Informes',
        scope: scopeTitle,
        fileName: `Informe_${formatDateKey(new Date())}.xlsx`,
        rowCount: analytics.rows.length,
      });
    }
  };

  const handleExportCsv = () => {
    const header = ['Fecha', 'RUT', 'Trabajador', 'Sección', 'Departamento', 'Jornada', 'Turno', 'Código', 'Novedad', 'Categoría', 'Feriado', 'Hrs Prog.', 'Hrs Reg.', 'Motivo', 'Observaciones', 'Documento', 'Justificado', 'Responsable'].join(',');
    const lines = analytics.rows.map(r => [
      escapeCsv(r.dateKey), escapeCsv(r.workerRut), escapeCsv(r.workerName), escapeCsv(r.section),
      escapeCsv(r.department), escapeCsv(r.scheduleLabel), escapeCsv(r.rotatingShiftCode ? `Turno ${r.rotatingShiftCode}` : ''),
      escapeCsv(r.shortCode), escapeCsv(r.typeName), escapeCsv(r.category), escapeCsv(r.isHoliday ? r.holidayName : ''),
      r.scheduledHours, r.workedHours, escapeCsv(r.reason),
      escapeCsv(r.comment), escapeCsv(r.documentRef), escapeCsv(r.isJustified ? 'Sí' : 'No'), escapeCsv(r.updatedBy),
    ].join(','));
    const csvName = `Informe_Asistencia_${formatDateKey(new Date())}.csv`;
    const blob = new Blob([`\uFEFF${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    triggerBlobDownload(blob, csvName);
    showToast('CSV exportado correctamente.', 'success');
    if (authToken) {
      void recordExportAuditApi(authToken, {
        format: 'CSV',
        module: 'Informes',
        scope: scopeTitle,
        fileName: csvName,
        rowCount: analytics.rows.length,
      });
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const pdfName = `Informe_Gerencial_${formatDateKey(new Date())}.pdf`;
      await generateGerencialPdfReport({
        title: scopeTitle,
        subtitle: `Registros: ${analytics.totalRecords} (Evaluables excl. LIB/PC: ${analytics.evaluableRecords}) | Horas prog: ${analytics.totalScheduledHours}h / Reg: ${analytics.totalWorkedHours}h`,
        user: user?.name ?? 'Administrador',
        kpis: [
          { label: 'Asist.', value: `${analytics.attendanceRate}% (${analytics.totalAttendances})` },
          { label: 'Inasist. AS/AC', value: `${analytics.absenceRate}% (${analytics.totalAbsencesUnnotified}/${analytics.totalAbsencesNotified})` },
          { label: 'LIB', value: String(analytics.totalRestLib) },
          { label: 'LIC', value: String(analytics.totalLicenses) },
          { label: 'PE', value: String(analytics.totalPermits) },
          { label: 'VAC', value: String(analytics.totalVacations) },
          { label: 'AT', value: `${analytics.totalLates} (${analytics.totalLateMinutes}m)` },
          { label: 'PC', value: String(analytics.totalCompensatory) },
        ],
        rows: analytics.rows.map(r => ({
          dateKey: r.dateKey,
          workerRut: r.workerRut,
          workerName: r.workerName,
          section: r.section,
          code: r.shortCode,
          category: r.category,
          scheduleLabel: `${r.scheduleLabel}${r.rotatingShiftCode ? ` T-${r.rotatingShiftCode}` : ''}`,
          typeName: r.typeName,
          reason: r.reason,
          comment: r.comment,
          updatedBy: r.updatedBy,
        })),
        fileName: pdfName,
      });
      showToast('PDF generado correctamente.', 'success');
      if (authToken) {
        void recordExportAuditApi(authToken, {
          format: 'PDF',
          module: 'Informes',
          scope: scopeTitle,
          fileName: pdfName,
          rowCount: analytics.rows.length,
        });
      }
    } catch {
      showToast('No se pudo generar el PDF.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  // Construcción SVG Donut para distribución por tipo
  const donutSegments = useMemo(() => {
    const items = analytics.distributionByType;
    const total = items.reduce((s, x) => s + x.count, 0);
    if (total === 0) return [];
    let acc = 0;
    const radius = 56;
    const circumference = 2 * Math.PI * radius;
    return items.map(item => {
      const fraction = item.count / total;
      const dash = fraction * circumference;
      const offset = acc * circumference;
      acc += fraction;
      return { ...item, dash, gap: circumference - dash, offset };
    });
  }, [analytics.distributionByType]);

  // Construcción SVG Line Chart para evolución mensual
  const linePoints = useMemo(() => {
    const list = analytics.monthlyEvolution;
    if (list.length === 0) return { attPath: '', absPath: '', pts: [] as { x: number; yAtt: number; yAbs: number; m: string; att: number; abs: number }[] };
    const w = 440;
    const h = 150;
    const padX = 28;
    const padY = 16;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;
    const pts = list.map((item, i) => {
      const x = list.length === 1 ? w / 2 : padX + (i / (list.length - 1)) * innerW;
      const yAtt = padY + ((100 - item.attendanceRate) / 100) * innerH;
      const yAbs = padY + ((100 - item.absenceRate) / 100) * innerH;
      return { x, yAtt, yAbs, m: item.month, att: item.attendanceRate, abs: item.absenceRate };
    });
    const attPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.yAtt}`).join(' ');
    const absPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.yAbs}`).join(' ');
    return { attPath, absPath, pts };
  }, [analytics.monthlyEvolution]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      {/* Cabecera y botones de exportación */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black dark:text-white">{scopeTitle}</h2>
          <p className="text-sm text-slate-500">
            Segmentación combinable en tiempo real · haz clic en cualquier KPI o barra para explorar los registros exactos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => setFilters(DEFAULT_REPORT_FILTERS)}>Limpiar filtros</Button>
          <Button size="sm" variant="soft" icon="download" className="whitespace-nowrap" onClick={handleExportXlsx} disabled={analytics.rows.length === 0}>Excel XLSX</Button>
          <Button size="sm" variant="secondary" icon="download" className="whitespace-nowrap" onClick={handleExportCsv} disabled={analytics.rows.length === 0}>CSV</Button>
          <Button size="sm" icon="download" className="whitespace-nowrap" onClick={() => void handleExportPdf()} isLoading={exportingPdf} disabled={analytics.rows.length === 0}>PDF</Button>
          <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => window.print()}>Imprimir</Button>
        </div>
      </div>

      {/* Filtros combinables */}
      <Card className="p-4 print:hidden">
        {filters.fromDate && filters.toDate && filters.toDate < filters.fromDate && (
          <div className="mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold">
            Rango de fechas invertido: la fecha <strong>Hasta</strong> ({filters.toDate}) es anterior a <strong>Desde</strong> ({filters.fromDate}).
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 text-xs text-slate-700 dark:text-slate-200">
          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Año
            <select value={filters.year} onChange={e => updateFilter('year', e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="ALL">Todos</option>
              {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Mes
            <select value={filters.month} onChange={e => updateFilter('month', e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="ALL">Todos</option>
              {MONTHS_ES.map(m => <option key={m.val} value={m.val}>{m.label}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Desde
            <input type="date" value={filters.fromDate} onChange={e => updateFilter('fromDate', e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal" />
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Hasta
            <input type="date" value={filters.toDate} onChange={e => updateFilter('toDate', e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal" />
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Día exacto
            <input type="date" value={filters.exactDay} onChange={e => updateFilter('exactDay', e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal" />
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Trabajador
            <select value={filters.workerId} onChange={e => updateFilter('workerId', e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="">Todos</option>
              {[...workers].sort((a, b) => a.name.localeCompare(b.name, 'es')).map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            RUT
            <input type="text" value={filters.rutQuery} onChange={e => updateFilter('rutQuery', e.target.value)} placeholder="Ej. 18.031..." className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal" />
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Sección
            <select value={filters.section} onChange={e => updateFilter('section', e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="">Todas</option>
              {sections.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Departamento
            <select value={filters.department} onChange={e => updateFilter('department', e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="">Todos</option>
              {availableDepartments.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Tipo de novedad
            <select value={filters.typeCode} onChange={e => updateFilter('typeCode', e.target.value)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="">Todos</option>
              {selectableCatalog.map(c => <option key={c.code} value={c.code}>[{c.shortCode}] {c.name}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Jornada
            <select value={filters.scheduleCode} onChange={e => updateFilter('scheduleCode', e.target.value as '' | WorkScheduleCode)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="">Todas</option>
              <option value="MANANA">Mañana</option>
              <option value="TARDE">Tarde</option>
              <option value="NOCHE">Noche</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Turno (A/B/C/D)
            <select value={filters.shiftCode} onChange={e => updateFilter('shiftCode', e.target.value as '' | 'NONE' | RotatingShiftCode)} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="">Todos</option>
              <option value="NONE">Sin turno</option>
              {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Feriados
            <select value={filters.holidayOnly} onChange={e => updateFilter('holidayOnly', e.target.value as ReportFilters['holidayOnly'])} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="ALL">Todos los días</option>
              <option value="HOLIDAY_ONLY">Solo feriados Chile</option>
              <option value="NON_HOLIDAY">Días regulares</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Justificación
            <select value={filters.justified} onChange={e => updateFilter('justified', e.target.value as ReportFilters['justified'])} className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal">
              <option value="ALL">Todas</option>
              <option value="JUSTIFIED">Con justificación</option>
              <option value="UNJUSTIFIED">Sin justificación</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 font-bold text-slate-500">
            Usuario que registró
            <input type="text" value={filters.updatedByQuery} onChange={e => updateFilter('updatedByQuery', e.target.value)} placeholder="Ej. admin..." className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal" />
          </label>
        </div>
      </Card>

      {/* Tarjetas KPI Gerenciales diferenciadas según catálogo central */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {([
          {
            hover: 'hover:border-indigo-400',
            filter: { baseStatus: '' as const, typeCode: '' },
            label: 'Dotación',
            value: <>{analytics.activeWorkers} <span className="text-xs font-normal text-slate-400">/ {analytics.totalWorkers}</span></>,
            valueClass: 'dark:text-white',
            sub: `${analytics.totalRecords} marcas (${analytics.evaluableRecords} eval.)`,
            subClass: 'text-slate-500',
          },
          {
            hover: 'hover:border-emerald-400',
            filter: { baseStatus: AttendanceStatus.PRESENT, typeCode: '' },
            label: 'Asistencia',
            value: `${analytics.attendanceRate}%`,
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            sub: `P: ${analytics.totalPresentNormal} · PP: ${analytics.totalPresentEarlyExit}`,
            subClass: 'text-emerald-700 dark:text-emerald-300',
          },
          {
            hover: 'hover:border-red-400',
            filter: { baseStatus: AttendanceStatus.ABSENT, typeCode: '' },
            label: 'Inasistencias',
            value: `${analytics.absenceRate}%`,
            valueClass: 'text-red-600 dark:text-red-400',
            sub: `AS: ${analytics.totalAbsencesUnnotified} · AC: ${analytics.totalAbsencesNotified}`,
            subClass: 'text-red-500 dark:text-red-300',
          },
          {
            hover: 'hover:border-teal-400',
            filter: { baseStatus: '' as const, typeCode: 'LIB' },
            label: 'Libres (LIB)',
            value: analytics.totalRestLib,
            valueClass: 'text-teal-600 dark:text-teal-400',
            sub: 'Excl. de inasistencias',
            subClass: 'text-slate-500',
          },
          {
            hover: 'hover:border-pink-400',
            filter: { baseStatus: '' as const, typeCode: 'LIC' },
            label: 'Licencias (LIC)',
            value: analytics.totalLicenses,
            valueClass: 'text-pink-600 dark:text-pink-400',
            sub: `Vacaciones (VAC): ${analytics.totalVacations}`,
            subClass: 'text-slate-500',
          },
          {
            hover: 'hover:border-purple-400',
            filter: { baseStatus: '' as const, typeCode: 'PE' },
            label: 'Permisos Esp. (PE)',
            value: analytics.totalPermits,
            valueClass: 'text-purple-600 dark:text-purple-400',
            sub: 'No es inasistencia',
            subClass: 'text-slate-500',
          },
          {
            hover: 'hover:border-orange-400',
            filter: { baseStatus: '' as const, typeCode: 'AT' },
            label: 'Atrasos (AT)',
            value: analytics.totalLates,
            valueClass: 'text-orange-600 dark:text-orange-400',
            sub: `${analytics.totalLateMinutes} min acum.`,
            subClass: 'text-orange-700 dark:text-orange-300',
          },
          {
            hover: 'hover:border-indigo-400',
            filter: { baseStatus: '' as const, typeCode: 'PC' },
            label: 'Pactos (PC) / Hrs',
            value: analytics.totalCompensatory,
            valueClass: 'text-indigo-600 dark:text-indigo-400',
            sub: `${analytics.totalWorkedHours}h / ${analytics.totalScheduledHours}h`,
            subClass: 'text-slate-500',
          },
        ]).map(kpi => (
          <Card
            key={kpi.label}
            role="button"
            tabIndex={0}
            aria-label={`Ver detalle de ${kpi.label}`}
            className={`p-3.5 cursor-pointer ${kpi.hover} focus:outline-none focus:ring-2 focus:ring-indigo-500`}
            onClick={() => drillDownToDetails(kpi.filter)}
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                drillDownToDetails(kpi.filter);
              }
            }}
          >
            <div className="text-[10px] font-bold uppercase text-slate-400">{kpi.label}</div>
            <div className={`text-xl font-black mt-1 ${kpi.valueClass}`}>{kpi.value}</div>
            <div className={`text-[10px] mt-1 ${kpi.subClass}`}>{kpi.sub}</div>
          </Card>
        ))}
      </div>

      {/* Distribución por Jornada y Turnos A/B/C/D */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="p-4 space-y-2">
          <h3 className="font-bold text-xs uppercase text-slate-500">Distribución por Jornada (Mañana / Tarde / Noche)</h3>
          <div className="flex flex-wrap gap-2">
            {analytics.distributionBySchedule.map(b => (
              <button
                key={b.key}
                type="button"
                onClick={() => drillDownToDetails({ scheduleCode: b.key as WorkScheduleCode })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-900/40 text-xs text-left hover:border-indigo-400"
              >
                <div className="font-black dark:text-white">{b.label}</div>
                <div className="text-[11px] text-slate-500">{b.count} reg. · {b.absences} aus. · {b.hoursScheduled}h prog.</div>
              </button>
            ))}
          </div>
        </Card>
        <Card className="p-4 space-y-2">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-xs uppercase text-slate-500">Distribución por Turno (A, B, C, D)</h3>
            {analytics.totalHolidayWork > 0 && (
              <button type="button" onClick={() => drillDownToDetails({ holidayOnly: 'HOLIDAY_ONLY' })} className="text-[11px] font-bold text-red-600 hover:underline">
                Trabajo en feriados: {analytics.totalHolidayWork}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {analytics.distributionByShift.map(b => (
              <button
                key={b.key}
                type="button"
                onClick={() => drillDownToDetails({ shiftCode: b.key as 'NONE' | RotatingShiftCode })}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-900/40 text-xs text-left hover:border-indigo-400"
              >
                <div className="font-black dark:text-white">{b.label}</div>
                <div className="text-[11px] text-slate-500">{b.count} reg. · {b.absences} aus.</div>
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* Gráficos: Líneas (Evolución Mensual), Barras (Comparativo Secciones), Donut (Novedades) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Evolución mensual (Líneas SVG) */}
        <Card className="p-5">
          <div className="flex justify-between items-center mb-3">
            <h3 className="font-bold dark:text-white text-sm">Evolución mensual (Asistencia vs Inasistencia)</h3>
            <div className="flex gap-2 text-[10px] font-bold">
              <span className="text-emerald-600">● Asist. %</span>
              <span className="text-red-500">● Aus. %</span>
            </div>
          </div>
          {linePoints.pts.length === 0 ? (
            <p className="text-xs text-slate-400 py-14 text-center">Sin registros suficientes para tendencia.</p>
          ) : (
            <>
              <svg viewBox="0 0 440 165" className="w-full h-44 overflow-visible" role="img" aria-label="Gráfico de líneas de evolución mensual">
                <line x1="28" y1="16" x2="412" y2="16" stroke="currentColor" className="text-slate-200 dark:text-gray-700" strokeDasharray="3 3" />
                <line x1="28" y1="83" x2="412" y2="83" stroke="currentColor" className="text-slate-200 dark:text-gray-700" strokeDasharray="3 3" />
                <line x1="28" y1="134" x2="412" y2="134" stroke="currentColor" className="text-slate-300 dark:text-gray-600" />
                {linePoints.pts.length > 1 && (
                  <>
                    <path d={linePoints.attPath} fill="none" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
                    <path d={linePoints.absPath} fill="none" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" />
                  </>
                )}
                {linePoints.pts.map(p => (
                  <g key={p.m} className="cursor-pointer" onClick={() => drillDownToDetails({ year: p.m.slice(0, 4), month: p.m.slice(5, 7) })}>
                    <circle cx={p.x} cy={p.yAtt} r="5" fill="#10b981" />
                    <circle cx={p.x} cy={p.yAbs} r="4" fill="#ef4444" />
                    <text x={p.x} y="154" textAnchor="middle" className="fill-slate-500 text-[9px] font-bold">{p.m}</text>
                    <text x={p.x} y={Math.max(11, p.yAtt - 8)} textAnchor="middle" className="fill-emerald-600 text-[9px] font-bold">{p.att}%</text>
                  </g>
                ))}
              </svg>
              <p className="text-[11px] text-slate-400 text-center mt-1">Haz clic en un mes para filtrar sus registros</p>
            </>
          )}
        </Card>

        {/* Comparativa de secciones (Barras) */}
        <Card className="p-5">
          <h3 className="font-bold dark:text-white text-sm mb-3">Comparación entre secciones</h3>
          <div className="space-y-3 max-h-52 overflow-y-auto pr-1">
            {analytics.sectionComparison.map(sec => {
              const secColor = getSectionColor(sec.section, sectionItems);
              return (
              <button
                key={sec.section}
                type="button"
                onClick={() => drillDownToDetails({ section: sec.section })}
                className="w-full text-left group"
              >
                <div className="flex justify-between items-center text-xs font-bold mb-1">
                  <span className="px-2.5 py-0.5 rounded-full border font-bold" style={getSectionBadgeStyle(secColor)}>
                    {sec.section} ({sec.workersCount})
                  </span>
                  <span className="text-slate-500">Asist. {sec.attendanceRate}% · Aus. {sec.absences}</span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-gray-700 overflow-hidden flex">
                  <div className="h-full transition-all" style={{ width: `${sec.attendanceRate}%`, backgroundColor: secColor }} />
                  <div className="bg-red-500 h-full transition-all" style={{ width: `${sec.absenceRate}%` }} />
                </div>
              </button>
              );
            })}
            {analytics.sectionComparison.length === 0 && (
              <p className="text-xs text-slate-400 text-center py-10">Sin secciones para comparar.</p>
            )}
          </div>
        </Card>

        {/* Circular / Donut por tipo de novedad */}
        <Card className="p-5">
          <h3 className="font-bold dark:text-white text-sm mb-3">Distribución por tipo de novedad</h3>
          {donutSegments.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-14">Sin novedades registradas.</p>
          ) : (
            <div className="flex items-center gap-4">
              <svg viewBox="0 0 150 150" className="w-36 h-36 shrink-0" role="img" aria-label="Gráfico circular por tipo de novedad">
                {donutSegments.map(seg => (
                  <circle
                    key={seg.code}
                    cx="75"
                    cy="75"
                    r="56"
                    fill="transparent"
                    stroke={seg.color}
                    strokeWidth="22"
                    strokeDasharray={`${seg.dash} ${seg.gap}`}
                    strokeDashoffset={-seg.offset}
                    transform="rotate(-90 75 75)"
                    className="cursor-pointer hover:opacity-80"
                    onClick={() => drillDownToDetails({ typeCode: seg.code })}
                  />
                ))}
                <text x="75" y="73" textAnchor="middle" className="fill-slate-800 dark:fill-white font-black text-lg">{analytics.totalRecords}</text>
                <text x="75" y="88" textAnchor="middle" className="fill-slate-400 text-[9px] font-bold">REGISTROS</text>
              </svg>
              <div className="flex-1 space-y-1.5 max-h-40 overflow-y-auto text-xs">
                {donutSegments.map(seg => (
                  <button
                    key={seg.code}
                    type="button"
                    onClick={() => drillDownToDetails({ typeCode: seg.code })}
                    className="w-full flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-gray-900/40 px-1.5 py-1 rounded"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
                      <span className="truncate dark:text-gray-200">{seg.name}</span>
                    </span>
                    <span className="font-bold text-slate-600 dark:text-gray-300 ml-2">{seg.count} ({seg.percentage}%)</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Rankings de inasistencia */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="font-bold dark:text-white text-sm mb-3">Trabajadores con mayor inasistencia / novedades</h3>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {analytics.topAbsentWorkers.map((w, idx) => (
              <button
                key={w.workerId}
                type="button"
                onClick={() => drillDownToDetails({ workerId: w.workerId })}
                className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 hover:ring-1 hover:ring-indigo-400 text-xs text-left"
              >
                <div>
                  <span className="font-black text-slate-400 mr-2">#{idx + 1}</span>
                  <span className="font-bold dark:text-white">{w.name}</span>
                  <span className="text-slate-400 ml-2">({w.section})</span>
                </div>
                <div className="flex gap-2 font-bold">
                  <Badge className="bg-red-100 text-red-700">{w.absences} aus.</Badge>
                  {w.licenses > 0 && <Badge className="bg-pink-100 text-pink-700">{w.licenses} lic.</Badge>}
                  {w.lates > 0 && <Badge className="bg-orange-100 text-orange-700">{w.lates} atr.</Badge>}
                </div>
              </button>
            ))}
            {analytics.topAbsentWorkers.length === 0 && (
              <p className="text-xs text-slate-400 text-center py-6">Sin inasistencias registradas bajo estos filtros.</p>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="font-bold dark:text-white text-sm mb-3">Ranking de secciones con mayor inasistencia</h3>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {analytics.topAbsentSections.map((sec, idx) => (
              <button
                key={sec.section}
                type="button"
                onClick={() => drillDownToDetails({ section: sec.section })}
                className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 hover:ring-1 hover:ring-indigo-400 text-xs text-left"
              >
                <div className="flex items-center gap-2">
                  <span className="font-black text-slate-400">#{idx + 1}</span>
                  <span className="px-2 py-0.5 rounded-full border font-bold" style={getSectionBadgeStyle(getSectionColor(sec.section, sectionItems))}>
                    {sec.section}
                  </span>
                  <span className="text-slate-400">· {sec.workersCount} trab.</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge className="bg-red-100 text-red-700">{sec.absences} ausencias ({sec.absenceRate}%)</Badge>
                </div>
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* Tabla detalle navegable (Drill-down) */}
      <div ref={detailRef}>
        <Card className="overflow-hidden">
          <div className="p-4 flex flex-wrap justify-between items-center gap-2">
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white">Registros que componen el resultado ({analytics.rows.length})</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">Coincide exactamente con los datos persistidos y exportaciones XLSX/CSV/PDF.</p>
            </div>
          </div>
          <div className="divider-fade" />
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100/90 dark:bg-gray-900 uppercase font-bold text-slate-700 dark:text-slate-200 sticky top-0 z-10 border-b border-slate-200 dark:border-gray-700">
                <tr>
                  <th className="p-3">Fecha</th>
                  <th className="p-3">RUT</th>
                  <th className="p-3">Trabajador</th>
                  <th className="p-3">Sección / Jornada</th>
                  <th className="p-3">Novedad</th>
                  <th className="p-3">Motivo</th>
                  <th className="p-3">Observaciones / Doc.</th>
                  <th className="p-3">Responsable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                {analytics.rows.slice(0, 300).map((r, idx) => (
                  <tr key={`${r.workerId}-${r.dateKey}-${idx}`} className="hover:bg-slate-50/70 dark:hover:bg-gray-700/30">
                    <td className="p-2.5 font-mono whitespace-nowrap dark:text-gray-200">{r.dateKey}</td>
                    <td className="p-2.5 font-mono text-slate-500 whitespace-nowrap">{r.workerRut}</td>
                    <td className="p-2.5 font-bold dark:text-white">{r.workerName}</td>
                    <td className="p-2.5 dark:text-gray-300">
                      <div>{r.section}</div>
                      <div className="text-[10px] text-slate-400">{r.scheduleLabel}{r.rotatingShiftCode ? ` · T-${r.rotatingShiftCode}` : ''}</div>
                    </td>
                    <td className="p-2.5">
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold text-white" style={{ backgroundColor: r.color }}>
                        {r.shortCode} · {r.typeName}
                      </span>
                    </td>
                    <td className="p-2.5 dark:text-gray-300">{r.reason || '—'}</td>
                    <td className="p-2.5 text-slate-500">
                      {r.comment || '—'}
                      {r.documentRef && <span className="ml-1 text-indigo-600 font-semibold">[Doc: {r.documentRef}]</span>}
                    </td>
                    <td className="p-2.5 text-slate-400">{r.updatedBy || '—'}</td>
                  </tr>
                ))}
                {analytics.rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400">No hay registros para la combinación de filtros actual.</td>
                  </tr>
                )}
              </tbody>
            </table>
            {analytics.rows.length > 300 && (
              <div className="p-3 text-center text-xs text-slate-400">Mostrando 300 de {analytics.rows.length} registros. Usa Excel/CSV/PDF para exportar el 100%.</div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
