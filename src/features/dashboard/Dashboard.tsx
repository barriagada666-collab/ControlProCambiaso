import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Card, Icon, Button, Badge, Toast } from '../../components/common/UiComponents';
import { STATUS_CONFIG } from '../../config/appConfig';
import { formatDateKey } from '../../utils/dateUtils';
import { generatePDFReport } from '../../services/pdfExportService';
import { triggerBlobDownload } from '../../services/excelExportService';
import { recordExportAuditApi } from '../../services/apiClient';
import { logEvent } from '../../utils/logger';
import {
  calculateDailyOverview,
  calculateExecutiveSectionInsights,
  calculateWeeklyStats,
  countConsecutiveAbsences,
  formatMonthKeyLabel,
} from '../../utils/statsUtils';
import { useToast } from '../../hooks/useToast';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';

const escapeCsv = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

export const Dashboard = () => {
  const { workers, attendance, user, sections, sectionItems, systemParams, authToken } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const [sectionFilter, setSectionFilter] = useState<string | null>(null);
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [tab, setTab] = useState<'overview' | 'alerts'>('overview');

  const todayKey = useMemo(() => formatDateKey(new Date()), []);

  const {
    stats: dailyStats,
    sections: sectionStats,
    criticalWorkers,
    unmarkedWorkers,
    unmarkedCount,
    unjustifiedAbsentCount,
    punctualityRate,
    isDayHoliday,
  } = useMemo(() => {
    return calculateDailyOverview(workers, attendance, todayKey, sectionFilter);
  }, [workers, attendance, todayKey, sectionFilter]);

  const weeklyStats = useMemo(() => {
    return calculateWeeklyStats(workers, attendance, sectionFilter);
  }, [workers, attendance, sectionFilter]);

  const executiveInsights = useMemo(
    () => calculateExecutiveSectionInsights(workers, attendance, sectionFilter, monthFilter),
    [workers, attendance, sectionFilter, monthFilter]
  );

  const consecutiveAbsenceAlerts = useMemo(() => {
    const threshold = Math.max(1, systemParams.maxConsecutiveAbsences);
    return workers
      .filter(w => w.active && (!sectionFilter || w.section === sectionFilter))
      .map(w => ({ worker: w, days: countConsecutiveAbsences(attendance[w.id], todayKey) }))
      .filter(item => item.days >= threshold)
      .sort((a, b) => b.days - a.days);
  }, [workers, attendance, todayKey, sectionFilter, systemParams.maxConsecutiveAbsences]);

  const handleExportPDF = async () => {
    try {
      await generatePDFReport(
        workers,
        attendance,
        'Reporte Diario de Asistencia',
        { start: new Date(), end: new Date() },
        user?.name || 'Usuario',
        sectionFilter
      );
      if (authToken) {
        void recordExportAuditApi(authToken, {
          format: 'PDF',
          module: 'Dashboard',
          scope: sectionFilter ?? 'Todas las Secciones',
          fileName: `Reporte_${todayKey}.pdf`,
          rowCount: dailyStats.totalWorkers,
        });
      }
      showToast('Reporte PDF descargado', 'success');
    } catch (error) {
      logEvent('error', 'Dashboard', 'exportPDF', 'Error generando reporte PDF', { err: error });
      showToast('No se pudo generar el PDF. Intenta nuevamente.', 'error');
    }
  };

  const handleExportCSV = () => {
    const active = workers
      .filter(w => w.active && (!sectionFilter || w.section === sectionFilter))
      .sort((a, b) => a.section.localeCompare(b.section, 'es') || a.name.localeCompare(b.name, 'es'));
    const header = 'RUT,Trabajador,Sección,Turno,Fecha,Estado,Observación';
    const lines = active.map(w => {
      const rec = attendance[w.id]?.[todayKey];
      const label = rec ? (STATUS_CONFIG[rec.status]?.label ?? rec.status) : 'Sin registro';
      return [
        escapeCsv(w.rut),
        escapeCsv(w.name),
        escapeCsv(w.section),
        escapeCsv(w.shift),
        todayKey,
        escapeCsv(label),
        escapeCsv(rec?.comment ?? ''),
      ].join(',');
    });
    const blob = new Blob([`\uFEFF${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    triggerBlobDownload(blob, `Asistencia_${todayKey}.csv`);
    if (authToken) {
      void recordExportAuditApi(authToken, {
        format: 'CSV',
        module: 'Dashboard',
        scope: sectionFilter ?? 'Todas las Secciones',
        fileName: `Asistencia_${todayKey}.csv`,
        rowCount: active.length,
      });
    }
    showToast('Reporte CSV descargado', 'success');
  };

  const topAbsWorker = executiveInsights.topAbsentWorkers[0] ?? null;
  const topLicWorker = executiveInsights.topLicenseWorkers[0] ?? null;
  const worstMonth = executiveInsights.worstAbsenceMonth;
  const activePeriodLabel = executiveInsights.activeMonthFilter
    ? formatMonthKeyLabel(executiveInsights.activeMonthFilter)
    : 'Todos los períodos registrados';

  return (
    <div className="space-y-6 animate-fadeIn pb-10">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 pointer-events-none">
          <div className="pointer-events-auto">
            <Toast message={toast.message} type={toast.type} onClose={hideToast} />
          </div>
        </div>
      )}

      {/* Encabezado Dashboard */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-3xl font-black text-slate-900 dark:text-white tracking-tight">Panel de Control</h2>
            {isDayHoliday && (
              <Badge className="bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/40 dark:text-purple-200 px-3 py-1">
                Feriado Legal Hoy
              </Badge>
            )}
          </div>
          <p className="text-slate-600 dark:text-slate-300 text-sm font-medium mt-0.5 capitalize">
            {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5 w-full lg:w-auto">
          <select
            aria-label="Filtrar dashboard por sección"
            className="px-3.5 py-2.5 rounded-xl border border-slate-300/90 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs"
            value={sectionFilter || ''}
            onChange={(e) => setSectionFilter(e.target.value || null)}
          >
            <option value="">Todas las Secciones</option>
            {sections.map(s => <option key={s} value={s}>{s}</option>)}
          </select>

          <select
            aria-label="Filtrar período histórico"
            className="px-3.5 py-2.5 rounded-xl border border-slate-300/90 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-900 dark:text-white text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs"
            value={executiveInsights.activeMonthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
          >
            <option value="">Todos los meses ({executiveInsights.availableMonths.length})</option>
            {executiveInsights.availableMonths.map(mk => (
              <option key={mk} value={mk}>{formatMonthKeyLabel(mk)}</option>
            ))}
          </select>

          <Button variant="secondary" className="whitespace-nowrap" onClick={handleExportCSV} icon="list">CSV</Button>
          <Button onClick={() => void handleExportPDF()} icon="upload" className="whitespace-nowrap shadow-lg shadow-indigo-500/20">PDF</Button>
        </div>
      </div>

      {/* Pestañas */}
      <div className="flex flex-wrap gap-2 bg-white/95 dark:bg-gray-800/95 p-1.5 rounded-2xl surface-card w-fit">
        <button
          type="button"
          onClick={() => setTab('overview')}
          className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all ${tab === 'overview' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-gray-700'}`}
        >
          <Icon name="chart" className="w-4 h-4" /> Resumen y KPIs Ejecutivos
        </button>
        <button
          type="button"
          onClick={() => setTab('alerts')}
          className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all ${tab === 'alerts' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-gray-700'}`}
        >
          <Icon name="alert" className="w-4 h-4" />
          Alertas operativas ({criticalWorkers.length + unmarkedCount})
        </button>
      </div>

      {/* KPI Cards Diarios (Hoy) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card className="p-5 border-l-4 border-l-indigo-600">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Dotación Activa / Total</p>
              <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-0.5">
                {dailyStats.totalWorkers}
                {executiveInsights.totalWorkersAll !== dailyStats.totalWorkers && (
                  <span className="text-sm font-bold text-slate-500 dark:text-slate-400"> / {executiveInsights.totalWorkersAll}</span>
                )}
              </h3>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{unmarkedCount} sin marcar hoy</span>
            </div>
            <Icon name="users" className="text-indigo-500/40 dark:text-indigo-400/50 w-8 h-8" />
          </div>
        </Card>
        <Card className="p-5 border-l-4 border-l-emerald-600">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Asistencia Hoy</p>
              <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-0.5">{dailyStats.attendanceRate}%</h3>
              <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{dailyStats.presentCount} Pres. · Punt. {punctualityRate}%</span>
            </div>
            <Icon name="check" className="text-emerald-500/45 dark:text-emerald-400/50 w-8 h-8" />
          </div>
        </Card>
        <Card className="p-5 border-l-4 border-l-amber-500">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Atrasos Hoy</p>
              <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-0.5">{dailyStats.lateCount}</h3>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Fuera de horario</span>
            </div>
            <Icon name="history" className="text-amber-500/50 dark:text-amber-400/50 w-8 h-8" />
          </div>
        </Card>
        <Card className="p-5 border-l-4 border-l-red-600">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Ausencias Hoy</p>
              <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-0.5">{dailyStats.absentCount}</h3>
              <span className="text-xs font-bold text-red-600 dark:text-red-300">{unjustifiedAbsentCount} Sin aviso (AS)</span>
            </div>
            <Icon name="bell" className="text-red-500/45 dark:text-red-400/50 w-8 h-8" />
          </div>
        </Card>
        <Card className="p-5 border-l-4 border-l-purple-600">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Justificados Hoy</p>
              <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-0.5">{dailyStats.workersOnLeave}</h3>
              <span className="text-xs font-semibold text-purple-700 dark:text-purple-300">Lic. / Vac. / Perm.</span>
            </div>
            <Icon name="archive" className="text-purple-500/45 dark:text-purple-400/50 w-8 h-8" />
          </div>
        </Card>
      </div>

      {/* KPIs Ejecutivos por Período e Histórico */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Indicadores Ejecutivos de Ausentismo y Licencias · {activePeriodLabel}
          </h3>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            LIB, LIC, VAC, PE y PC no suman como inasistencia
          </span>
        </div>
        <div className="divider-fade" />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="p-5 border-t-4 border-t-red-600">
            <p className="text-[11px] font-black uppercase tracking-wide text-slate-600 dark:text-slate-300">Mes con Más Ausencias</p>
            <div className="text-xl font-black text-red-700 dark:text-red-300 mt-1">
              {worstMonth ? worstMonth.label : 'Sin registros'}
            </div>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mt-1">
              {worstMonth
                ? `${worstMonth.totalAbsences} ausencia(s) · ${worstMonth.absenceRate}% (AS: ${worstMonth.asCount}, AC: ${worstMonth.acCount})`
                : 'Importa o registra marcas para analizar meses.'}
            </p>
          </Card>

          <Card className="p-5 border-t-4 border-t-amber-500">
            <p className="text-[11px] font-black uppercase tracking-wide text-slate-600 dark:text-slate-300">Ausencias y Novedades ({activePeriodLabel})</p>
            <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
              {executiveInsights.totals.totalAbsences} <span className="text-sm font-bold text-red-600 dark:text-red-300">({executiveInsights.totals.absenceRate}%)</span>
            </div>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mt-1">
              AS: {executiveInsights.totals.asCount} · AC: {executiveInsights.totals.acCount} · LIC: {executiveInsights.totals.licCount} · VAC: {executiveInsights.totals.vacCount} · PE: {executiveInsights.totals.peCount} · AT: {executiveInsights.totals.atCount} · PC: {executiveInsights.totals.pcCount}
            </p>
          </Card>

          <Card className="p-5 border-t-4 border-t-rose-600">
            <p className="text-[11px] font-black uppercase tracking-wide text-slate-600 dark:text-slate-300">Mayor Ausentismo Individual</p>
            <div className="text-lg font-black text-slate-900 dark:text-white mt-1 truncate" title={topAbsWorker?.worker.name}>
              {topAbsWorker ? topAbsWorker.worker.name : 'Sin ausencias'}
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              {topAbsWorker ? (
                <>
                  <Badge className="bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200">{topAbsWorker.totalAbsences} días ({topAbsWorker.absenceRate}%)</Badge>
                  <span>{topAbsWorker.worker.section}</span>
                </>
              ) : (
                <span>0 inasistencias AS/AC en el período</span>
              )}
            </div>
          </Card>

          <Card className="p-5 border-t-4 border-t-pink-600">
            <p className="text-[11px] font-black uppercase tracking-wide text-slate-600 dark:text-slate-300">Mayor Licencia Médica (LIC)</p>
            <div className="text-lg font-black text-slate-900 dark:text-white mt-1 truncate" title={topLicWorker?.worker.name}>
              {topLicWorker ? topLicWorker.worker.name : 'Sin licencias'}
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
              {topLicWorker ? (
                <>
                  <Badge className="bg-pink-100 text-pink-800 dark:bg-pink-900/50 dark:text-pink-200">{topLicWorker.licCount} días LIC</Badge>
                  <span>{topLicWorker.worker.section}</span>
                </>
              ) : (
                <span>0 días de licencia en el período</span>
              )}
            </div>
          </Card>
        </div>
      </div>

      {tab === 'alerts' && (
        <Card title="Monitor de Alertas y Brechas (Umbral configurado)" className="p-5 space-y-4">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Meta mínima de asistencia configurada: <strong>{Math.round(systemParams.minAttendanceThreshold * 100)}%</strong> · Alerta por ausencias consecutivas: <strong>{systemParams.maxConsecutiveAbsences} días</strong>.
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl border border-red-200/80 dark:border-red-800/60 bg-red-50/50 dark:bg-red-900/15 space-y-2">
              <h4 className="text-xs font-black uppercase text-red-800 dark:text-red-200">
                Secciones bajo meta ({sectionStats.filter(s => s.rate < Math.round(systemParams.minAttendanceThreshold * 100)).length})
              </h4>
              {sectionStats.filter(s => s.rate < Math.round(systemParams.minAttendanceThreshold * 100)).map(s => (
                <div key={s.name} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-slate-200/80 dark:border-gray-700">
                  <span className="px-2 py-0.5 rounded-full font-bold border" style={getSectionBadgeStyle(getSectionColor(s.name, sectionItems))}>
                    {s.name}
                  </span>
                  <span className="font-mono font-bold text-red-700 dark:text-red-300">{s.rate}% asist.</span>
                </div>
              ))}
              {sectionStats.filter(s => s.rate < Math.round(systemParams.minAttendanceThreshold * 100)).length === 0 && (
                <p className="text-xs text-emerald-700 dark:text-emerald-300 font-semibold">Todas las secciones cumplen la meta mínima.</p>
              )}
            </div>
            <div className="p-4 rounded-2xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-900/15 space-y-2">
              <h4 className="text-xs font-black uppercase text-amber-800 dark:text-amber-200">
                Ausencias consecutivas (&ge; {systemParams.maxConsecutiveAbsences} días: {consecutiveAbsenceAlerts.length}) · Críticas hoy ({criticalWorkers.length})
              </h4>
              {consecutiveAbsenceAlerts.slice(0, 5).map(item => (
                <div key={`consec-${item.worker.id}`} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-red-200/70 dark:border-red-800/50">
                  <span className="font-bold text-slate-800 dark:text-white truncate">{item.worker.name} ({item.worker.section})</span>
                  <Badge className="bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200">{item.days} días seguidos</Badge>
                </div>
              ))}
              {criticalWorkers.slice(0, 6).map(w => (
                <div key={w.id} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-slate-200/80 dark:border-gray-700">
                  <span className="font-bold text-slate-800 dark:text-white truncate">{w.name} ({w.section})</span>
                  <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">{w.statusLabel}</Badge>
                </div>
              ))}
              {criticalWorkers.length === 0 && consecutiveAbsenceAlerts.length === 0 && (
                <p className="text-xs text-emerald-700 dark:text-emerald-300 font-semibold">Sin novedades críticas ni ausencias prolongadas.</p>
              )}
            </div>
          </div>
        </Card>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Matriz de tipos de ausencia y novedades por sección */}
          <Card
            title="Detalle de Ausencias, Licencias y Novedades por Sección"
            subtitle={`Desglose completo de registros para ${activePeriodLabel}`}
            className="overflow-hidden"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-50/90 dark:bg-gray-900/70 text-[11px] uppercase font-bold text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="py-3 px-4">Sección</th>
                    <th className="py-3 px-3 text-center">Dot.</th>
                    <th className="py-3 px-3 text-center text-emerald-700 dark:text-emerald-300">Pres.</th>
                    <th className="py-3 px-3 text-center text-red-700 dark:text-red-300" title="Ausente sin aviso">AS</th>
                    <th className="py-3 px-3 text-center text-amber-700 dark:text-amber-300" title="Ausente con aviso">AC</th>
                    <th className="py-3 px-3 text-center text-red-700 dark:text-red-300">Total Aus.</th>
                    <th className="py-3 px-3 text-center">% Aus.</th>
                    <th className="py-3 px-3 text-center text-pink-700 dark:text-pink-300" title="Licencia médica">LIC</th>
                    <th className="py-3 px-3 text-center text-blue-700 dark:text-blue-300" title="Vacaciones">VAC</th>
                    <th className="py-3 px-3 text-center text-purple-700 dark:text-purple-300" title="Permiso Especial">PE</th>
                    <th className="py-3 px-3 text-center text-orange-700 dark:text-orange-300" title="Atrasos">AT</th>
                    <th className="py-3 px-3 text-center text-teal-700 dark:text-teal-300" title="Días libres">LIB</th>
                    <th className="py-3 px-4 text-right">% Asist.</th>
                  </tr>
                </thead>
                <tbody>
                  {executiveInsights.sectionBreakdowns.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="py-8 text-center text-slate-500 dark:text-slate-300">No hay trabajadores ni novedades para mostrar.</td>
                    </tr>
                  ) : executiveInsights.sectionBreakdowns.map(sec => {
                    const secColor = getSectionColor(sec.sectionName, sectionItems);
                    return (
                      <tr key={sec.sectionName} className="border-t border-slate-200/60 dark:border-slate-700/50 hover:bg-slate-50/70 dark:hover:bg-gray-900/35 transition-colors">
                        <td className="py-2.5 px-4">
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold border" style={getSectionBadgeStyle(secColor)}>
                            {sec.sectionName}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-800 dark:text-slate-200">{sec.activeWorkers}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-emerald-700 dark:text-emerald-300">{sec.presentCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-red-700 dark:text-red-300">{sec.asCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-amber-700 dark:text-amber-300">{sec.acCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-black text-red-700 dark:text-red-300">{sec.totalAbsences}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-800 dark:text-slate-200">{sec.absenceRate}%</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-pink-700 dark:text-pink-300">{sec.licCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-blue-700 dark:text-blue-300">{sec.vacCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-purple-700 dark:text-purple-300">{sec.peCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-orange-700 dark:text-orange-300">{sec.atCount}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-teal-700 dark:text-teal-300">{sec.libCount}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-black text-slate-900 dark:text-white">{sec.attendanceRate}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Rankings de Personal con Más Ausencias y Más Licencias */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title="Personal con Más Ausencias (AS + AC)" subtitle={`Top inasistencias en ${activePeriodLabel}`}>
              <div className="p-4 space-y-2.5">
                {executiveInsights.topAbsentWorkers.length === 0 ? (
                  <p className="text-center text-slate-500 dark:text-slate-300 py-6 text-xs">Sin inasistencias registradas en este período.</p>
                ) : executiveInsights.topAbsentWorkers.map((item, idx) => (
                  <div key={item.worker.id}>
                    <div className="flex items-center justify-between gap-3 py-1.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${idx === 0 ? 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200' : 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}`}>
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 dark:text-white truncate">{item.worker.name}</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">{item.worker.section} · RUT {item.worker.rut}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge className="bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200">
                          {item.totalAbsences} día{item.totalAbsences === 1 ? '' : 's'} ({item.absenceRate}%)
                        </Badge>
                        <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                          AS:{item.asCount} AC:{item.acCount}
                        </span>
                      </div>
                    </div>
                    {idx < executiveInsights.topAbsentWorkers.length - 1 && <div className="divider-fade mt-1" />}
                  </div>
                ))}
              </div>
            </Card>

            <Card title="Personal con Más Licencias Médicas (LIC)" subtitle={`Días acumulados de licencia médica en ${activePeriodLabel}`}>
              <div className="p-4 space-y-2.5">
                {executiveInsights.topLicenseWorkers.length === 0 ? (
                  <p className="text-center text-slate-500 dark:text-slate-300 py-6 text-xs">Sin licencias médicas registradas en este período.</p>
                ) : executiveInsights.topLicenseWorkers.map((item, idx) => (
                  <div key={item.worker.id}>
                    <div className="flex items-center justify-between gap-3 py-1.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${idx === 0 ? 'bg-pink-100 text-pink-800 dark:bg-pink-900/60 dark:text-pink-200' : 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}`}>
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 dark:text-white truncate">{item.worker.name}</div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">{item.worker.section} · RUT {item.worker.rut}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge className="bg-pink-100 text-pink-800 dark:bg-pink-900/50 dark:text-pink-200">
                          {item.licCount} día{item.licCount === 1 ? '' : 's'} LIC
                        </Badge>
                        {(item.vacCount > 0 || item.peCount > 0) && (
                          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                            {item.vacCount > 0 ? `VAC:${item.vacCount} ` : ''}{item.peCount > 0 ? `PE:${item.peCount}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    {idx < executiveInsights.topLicenseWorkers.length - 1 && <div className="divider-fade mt-1" />}
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* Gráficos de Evolución Mensual / Anual y Distribución por Tipo */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card title="Evolución Mensual y Anual" subtitle="Comparativa visual de ausencias (AS+AC), licencias (LIC) y atrasos (AT)">
              <div className="p-4 space-y-4">
                {executiveInsights.monthlyBreakdown.length === 0 ? (
                  <p className="text-center text-slate-600 dark:text-slate-300 py-8 text-xs">Sin datos históricos para graficar.</p>
                ) : (() => {
                  const recent = executiveInsights.monthlyBreakdown.slice(-6);
                  const maxVal = Math.max(1, ...recent.map(m => m.totalAbsences + m.licCount + m.atCount));
                  return (
                    <>
                      <div className="flex items-end justify-between gap-2 h-44 pt-4">
                        {recent.map(m => {
                          const hAbs = Math.round((m.totalAbsences / maxVal) * 100);
                          const hLic = Math.round((m.licCount / maxVal) * 100);
                          const hAt = Math.round((m.atCount / maxVal) * 100);
                          return (
                            <div key={m.monthKey} className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full" title={`${m.label}: Aus ${m.totalAbsences}, LIC ${m.licCount}, AT ${m.atCount}`}>
                              <span className="text-[10px] font-mono font-bold text-slate-700 dark:text-slate-200">
                                {m.totalAbsences + m.licCount + m.atCount}
                              </span>
                              <div className="w-full max-w-[42px] flex items-end justify-center gap-0.5 h-32 bg-slate-100/80 dark:bg-gray-900/50 rounded-t-lg px-1 pt-1">
                                <div className="flex-1 bg-red-500 rounded-t transition-all" style={{ height: `${hAbs}%` }} title={`Ausencias: ${m.totalAbsences}`} />
                                <div className="flex-1 bg-pink-500 rounded-t transition-all" style={{ height: `${hLic}%` }} title={`Licencias LIC: ${m.licCount}`} />
                                <div className="flex-1 bg-amber-500 rounded-t transition-all" style={{ height: `${hAt}%` }} title={`Atrasos AT: ${m.atCount}`} />
                              </div>
                              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate max-w-full">
                                {m.monthKey.slice(5)}/{m.monthKey.slice(2, 4)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="divider-fade" />
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <div className="flex items-center gap-3">
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" /> Ausencias</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-pink-500 inline-block" /> LIC</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" /> AT</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {executiveInsights.yearlyBreakdown.map(y => (
                            <span key={y.year} className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-gray-900 font-mono font-bold text-slate-700 dark:text-slate-200">
                              {y.year}: {y.totalAbsences} aus. ({y.absenceRate}%)
                            </span>
                          ))}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </Card>

            <Card title="Distribución por Tipo de Novedad" subtitle={`Frecuencia real de eventos en ${activePeriodLabel}`}>
              <div className="p-4 space-y-2.5">
                {(() => {
                  const t = executiveInsights.totals;
                  const distItems = [
                    { code: 'AS', label: 'Ausente sin aviso (AS)', count: t.asCount, color: '#ef4444' },
                    { code: 'AC', label: 'Ausente con aviso (AC)', count: t.acCount, color: '#f59e0b' },
                    { code: 'LIC', label: 'Licencia médica (LIC)', count: t.licCount, color: '#ec4899' },
                    { code: 'AT', label: 'Atrasos (AT)', count: t.atCount, color: '#f97316' },
                    { code: 'PE', label: 'Permiso Especial (PE)', count: t.peCount, color: '#8b5cf6' },
                    { code: 'VAC', label: 'Vacaciones (VAC)', count: t.vacCount, color: '#3b82f6' },
                    { code: 'LIB', label: 'Libre / Descanso (LIB)', count: t.libCount, color: '#14b8a6' },
                    { code: 'PC', label: 'Pacto Compensatorio (PC)', count: t.pcCount, color: '#6366f1' },
                  ].filter(item => item.count > 0);
                  const maxItem = Math.max(1, ...distItems.map(i => i.count));
                  if (distItems.length === 0) {
                    return <p className="text-center text-slate-600 dark:text-slate-300 py-8 text-xs">Sin novedades o incidencias en este período.</p>;
                  }
                  return distItems.map(item => (
                    <div key={item.code} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                        <span>{item.label}</span>
                        <span className="font-mono font-bold">{item.count}</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-200/70 dark:bg-gray-700 overflow-hidden">
                        <div className="h-full rounded-full transition-all" style={{ width: `${Math.round((item.count / maxItem) * 100)}%`, backgroundColor: item.color }} />
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              <Card title="Tendencia Semanal (Días Laborables)" className="p-2 h-80 flex flex-col">
                <div className="flex items-end justify-between flex-1 min-h-0 p-6 gap-2">
                  {weeklyStats.map((d, i) => (
                    <div
                      key={i}
                      title={`${d.fullDate}: ${d.isOff ? 'Día no laboral' : `${d.rate}%`}`}
                      className={`flex-1 flex flex-col justify-end items-center gap-1.5 group relative h-full ${d.isOff ? 'opacity-60' : ''}`}
                    >
                      <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-slate-300">
                        {d.isOff ? '—' : `${d.rate}%`}
                      </span>
                      <div className="w-full bg-slate-200/70 dark:bg-gray-700 rounded-t-lg relative overflow-hidden flex-1 min-h-0">
                        <div className={`absolute bottom-0 w-full transition-all duration-700 ${d.rate > 90 ? 'bg-indigo-600' : 'bg-amber-500'}`} style={{ height: `${d.rate}%` }}></div>
                      </div>
                      <span className={`text-[10px] font-bold uppercase ${d.isOff ? 'text-red-500 dark:text-red-300' : 'text-slate-600 dark:text-slate-300'}`}>{d.label}</span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card title={sectionFilter ? `Cumplimiento Hoy: ${sectionFilter}` : 'Cumplimiento Hoy por Sección'}>
                <div className="p-4 space-y-4">
                  {sectionStats.length === 0 && <p className="text-center text-slate-500 dark:text-slate-300 py-4">No hay datos disponibles.</p>}
                  {sectionStats.map((s, idx) => {
                    const secColor = getSectionColor(s.name, sectionItems);
                    const belowTarget = s.rate < Math.round(systemParams.minAttendanceThreshold * 100);
                    return (
                      <div key={s.name}>
                        <div className="flex justify-between items-center text-sm mb-1.5">
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold border" style={getSectionBadgeStyle(secColor)}>
                            {s.name}
                          </span>
                          <span className={`font-mono text-xs font-bold ${belowTarget ? 'text-amber-700 dark:text-amber-300' : 'text-slate-700 dark:text-slate-200'}`}>
                            {s.present}/{s.total} ({s.rate}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full bg-slate-200/70 dark:bg-gray-700 rounded-full overflow-hidden">
                          <div className="h-full transition-all rounded-full" style={{ width: `${s.rate}%`, backgroundColor: secColor }}></div>
                        </div>
                        {idx < sectionStats.length - 1 && <div className="divider-fade mt-3" />}
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>

            <div className="space-y-6">
              <Card title="Novedades Críticas (Hoy)" className="h-96 flex flex-col">
                <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                  {criticalWorkers.length === 0 && (
                    <div className="text-center text-slate-500 dark:text-slate-300 py-10 flex flex-col items-center">
                      <Icon name="check" className="w-8 h-8 mb-2 opacity-50" />Sin novedades críticas hoy.
                    </div>
                  )}
                  {criticalWorkers.map(w => (
                    <div key={w.id} className="flex items-center gap-3 p-3 bg-slate-50/90 dark:bg-gray-900/60 rounded-xl border border-slate-200/80 dark:border-gray-700">
                      <div className="w-10 h-10 rounded-full bg-white dark:bg-gray-800 flex items-center justify-center font-bold text-slate-600 dark:text-slate-200 overflow-hidden border border-slate-200 dark:border-gray-600">
                        {w.photo ? <img src={w.photo} alt={w.name} className="w-full h-full object-cover" /> : (w.name[0] ?? '?')}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-sm truncate text-slate-900 dark:text-white">{w.name}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300">{w.section}</p>
                      </div>
                      <Badge className={w.category === 'ABSENT' ? 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'}>{w.statusLabel}</Badge>
                    </div>
                  ))}
                </div>
              </Card>

              <Card title="Comparativa Mensual de Ausencias">
                <div className="p-4 space-y-2.5 max-h-72 overflow-y-auto custom-scrollbar">
                  {executiveInsights.monthlyBreakdown.length === 0 ? (
                    <p className="text-center text-slate-500 dark:text-slate-300 py-4 text-xs">Sin datos históricos mensuales.</p>
                  ) : [...executiveInsights.monthlyBreakdown].reverse().map((m, idx, arr) => {
                    const isWorst = worstMonth?.monthKey === m.monthKey && m.totalAbsences > 0;
                    return (
                      <div key={m.monthKey}>
                        <div className="flex items-center justify-between gap-2 py-1">
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span>{m.label}</span>
                              {isWorst && <Badge className="bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200">Pico</Badge>}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              AS:{m.asCount} · AC:{m.acCount} · LIC:{m.licCount}
                            </div>
                          </div>
                          <span className="font-mono text-xs font-black text-red-700 dark:text-red-300">
                            {m.totalAbsences} ({m.absenceRate}%)
                          </span>
                        </div>
                        {idx < arr.length - 1 && <div className="divider-fade mt-1.5" />}
                      </div>
                    );
                  })}
                </div>
              </Card>

              <Card title={`Top Atrasos (${activePeriodLabel})`}>
                <div className="p-4 space-y-2">
                  {executiveInsights.topLateWorkersPeriod.map((t, i) => (
                    <div key={t.worker.id}>
                      <div className="flex justify-between items-center py-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${i === 0 ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200' : 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}`}>#{i + 1}</span>
                          <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[140px]">{t.worker.name}</span>
                        </div>
                        <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                          {t.lateCount} {t.lateCount === 1 ? 'vez' : 'veces'}{t.lateMinutes > 0 ? ` (${t.lateMinutes}m)` : ''}
                        </Badge>
                      </div>
                      {i < executiveInsights.topLateWorkersPeriod.length - 1 && <div className="divider-fade mt-1" />}
                    </div>
                  ))}
                  {executiveInsights.topLateWorkersPeriod.length === 0 && <p className="text-center text-slate-600 dark:text-slate-300 py-2 text-xs">Sin atrasos registrados en el período</p>}
                </div>
              </Card>

              <Card title={`Sin Registro Hoy (${unmarkedCount})`}>
                <div className="p-4 space-y-2 max-h-60 overflow-y-auto custom-scrollbar">
                  {unmarkedWorkers.slice(0, 12).map(w => (
                    <div key={w.id} className="flex justify-between items-center text-xs p-2 rounded-lg bg-slate-50 dark:bg-gray-900/50 border border-slate-200/60 dark:border-gray-700/60">
                      <span className="font-semibold text-slate-800 dark:text-gray-200 truncate">{w.name}</span>
                      <Badge>{w.section}</Badge>
                    </div>
                  ))}
                  {unmarkedWorkers.length === 0 && (
                    <p className="text-center text-emerald-700 dark:text-emerald-300 text-xs font-semibold py-2">Toda la dotación tiene registro hoy.</p>
                  )}
                  {unmarkedWorkers.length > 12 && (
                    <p className="text-[11px] text-center text-slate-600 dark:text-slate-300">+{unmarkedWorkers.length - 12} más sin registro</p>
                  )}
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
