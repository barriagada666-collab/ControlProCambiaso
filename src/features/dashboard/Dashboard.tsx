import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Card, Icon, Button, Badge, Toast } from '../../components/common/UiComponents';
import { STATUS_CONFIG } from '../../config/appConfig';
import { formatDateKey } from '../../utils/dateUtils';
import { generatePDFReport } from '../../services/pdfExportService';
import { logEvent } from '../../utils/logger';
import { 
  calculateDailyOverview, 
  calculateWeeklyStats, 
  calculateTopLateWorkers,
  countConsecutiveAbsences,
} from '../../utils/statsUtils';
import { useToast } from '../../hooks/useToast';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';

const escapeCsv = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

export const Dashboard = () => {
  const { workers, attendance, user, sections, sectionItems, systemParams } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const [sectionFilter, setSectionFilter] = useState<string | null>(null);
  const [tab, setTab] = useState<'overview' | 'alerts'>('overview');
  
  const todayKey = useMemo(() => formatDateKey(new Date()), []);

  // Cálculo diario optimizado con filtro de sección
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

  const topLateWorkers = useMemo(() => {
    return calculateTopLateWorkers(workers, attendance, sectionFilter);
  }, [workers, attendance, sectionFilter]);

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
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `Asistencia_${todayKey}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    showToast('Reporte CSV descargado', 'success');
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
       {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}
       <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-2">
           <div>
               <h2 className="text-2xl font-black text-slate-800 dark:text-white flex items-center gap-2">
                   Dashboard Operativo
                   {isDayHoliday && <Badge className="bg-red-100 text-red-600 border-red-200">Feriado Oficial</Badge>}
               </h2>
               <p className="text-slate-500 dark:text-gray-400 text-sm font-medium">
                   {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
               </p>
           </div>
           <div className="flex gap-3 w-full lg:w-auto">
              <select
                aria-label="Filtrar dashboard por sección"
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs"
                value={sectionFilter || ''}
                onChange={(e) => setSectionFilter(e.target.value || null)}
              >
                <option value="">Todas las Secciones</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <Button variant="secondary" className="whitespace-nowrap" onClick={handleExportCSV} icon="list">CSV</Button>
              <Button onClick={() => void handleExportPDF()} icon="upload" className="whitespace-nowrap shadow-lg shadow-indigo-500/20">PDF</Button>
           </div>
       </div>

       <div className="flex flex-wrap gap-2 bg-white dark:bg-gray-800 p-1.5 rounded-2xl border border-slate-100 dark:border-gray-700 w-fit">
         <button
           type="button"
           onClick={() => setTab('overview')}
           className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all ${tab === 'overview' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-700'}`}
         >
           <Icon name="chart" className="w-4 h-4" /> Resumen general
         </button>
         <button
           type="button"
           onClick={() => setTab('alerts')}
           className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all ${tab === 'alerts' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-700'}`}
         >
           <Icon name="alert" className="w-4 h-4" />
           Alertas operativas ({criticalWorkers.length + unmarkedCount})
         </button>
       </div>

       {/* KPI Cards Row */}
       <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
           <Card className="p-5 border-l-4 border-indigo-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Dotación</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.totalWorkers}</h3>
                       <span className="text-xs font-medium text-slate-500">{unmarkedCount} sin marcar hoy</span>
                   </div>
                   <Icon name="users" className="text-indigo-200 w-8 h-8" />
               </div>
           </Card>
           <Card className="p-5 border-l-4 border-emerald-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Asistencia</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.attendanceRate}%</h3>
                       <span className="text-xs font-bold text-emerald-600">{dailyStats.presentCount} Presentes · Punt. {punctualityRate}%</span>
                   </div>
                   <Icon name="check" className="text-emerald-200 w-8 h-8" />
               </div>
           </Card>
           <Card className="p-5 border-l-4 border-amber-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Atrasos</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.lateCount}</h3>
                       <span className="text-xs font-medium text-slate-500">Fuera de horario</span>
                   </div>
                   <Icon name="history" className="text-amber-200 w-8 h-8" />
               </div>
           </Card>
           <Card className="p-5 border-l-4 border-red-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Ausencias</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.absentCount}</h3>
                       <span className="text-xs font-bold text-red-500">{unjustifiedAbsentCount} Sin aviso (AS)</span>
                   </div>
                   <Icon name="bell" className="text-red-200 w-8 h-8" />
               </div>
           </Card>
           <Card className="p-5 border-l-4 border-purple-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Justificados</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.workersOnLeave}</h3>
                       <span className="text-xs font-medium text-purple-600">Lic. / Vac. / Perm.</span>
                   </div>
                   <Icon name="archive" className="text-purple-200 w-8 h-8" />
               </div>
           </Card>
       </div>

       {tab === 'alerts' && (
         <Card title="Monitor de Alertas y Brechas (Umbral configurado)" className="p-5 space-y-4">
           <div className="text-xs text-slate-500">
             Meta mínima de asistencia configurada: <strong>{Math.round(systemParams.minAttendanceThreshold * 100)}%</strong> · Alerta por ausencias consecutivas: <strong>{systemParams.maxConsecutiveAbsences} días</strong>.
           </div>
           <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
             <div className="p-4 rounded-2xl border border-red-100 bg-red-50/40 dark:bg-red-900/10 space-y-2">
               <h4 className="text-xs font-black uppercase text-red-700 dark:text-red-300">
                 Secciones bajo meta ({sectionStats.filter(s => s.rate < Math.round(systemParams.minAttendanceThreshold * 100)).length})
               </h4>
               {sectionStats.filter(s => s.rate < Math.round(systemParams.minAttendanceThreshold * 100)).map(s => (
                 <div key={s.name} className="flex items-center justify-between text-xs p-2 rounded-xl bg-white dark:bg-gray-800 border border-slate-100">
                   <span className="px-2 py-0.5 rounded-full font-bold border" style={getSectionBadgeStyle(getSectionColor(s.name, sectionItems))}>
                     {s.name}
                   </span>
                   <span className="font-mono font-bold text-red-600">{s.rate}% asist.</span>
                 </div>
               ))}
               {sectionStats.filter(s => s.rate < Math.round(systemParams.minAttendanceThreshold * 100)).length === 0 && (
                 <p className="text-xs text-emerald-600 font-semibold">Todas las secciones cumplen la meta mínima.</p>
               )}
             </div>
             <div className="p-4 rounded-2xl border border-amber-100 bg-amber-50/40 dark:bg-amber-900/10 space-y-2">
               <h4 className="text-xs font-black uppercase text-amber-700 dark:text-amber-300">
                 Ausencias consecutivas (&ge; {systemParams.maxConsecutiveAbsences} días: {consecutiveAbsenceAlerts.length}) · Críticas hoy ({criticalWorkers.length})
               </h4>
               {consecutiveAbsenceAlerts.slice(0, 5).map(item => (
                 <div key={`consec-${item.worker.id}`} className="flex items-center justify-between text-xs p-2 rounded-xl bg-white dark:bg-gray-800 border border-red-100">
                   <span className="font-bold truncate">{item.worker.name} ({item.worker.section})</span>
                   <Badge className="bg-red-100 text-red-700">{item.days} días seguidos</Badge>
                 </div>
               ))}
               {criticalWorkers.slice(0, 6).map(w => (
                 <div key={w.id} className="flex items-center justify-between text-xs p-2 rounded-xl bg-white dark:bg-gray-800 border border-slate-100">
                   <span className="font-bold truncate">{w.name} ({w.section})</span>
                   <Badge className="bg-amber-100 text-amber-700">{w.statusLabel}</Badge>
                 </div>
               ))}
               {criticalWorkers.length === 0 && consecutiveAbsenceAlerts.length === 0 && (
                 <p className="text-xs text-emerald-600 font-semibold">Sin novedades críticas ni ausencias prolongadas.</p>
               )}
             </div>
           </div>
         </Card>
       )}

       <div className={tab === 'overview' ? 'grid grid-cols-1 lg:grid-cols-3 gap-6' : 'hidden'}>
           <div className="lg:col-span-2 space-y-6">
               <Card title="Tendencia Semanal (Días Laborables)" className="p-2 h-80 flex flex-col">
                   <div className="flex items-end justify-between flex-1 min-h-0 p-6 gap-2">
                       {weeklyStats.map((d, i) => (
                           <div
                             key={i}
                             title={`${d.fullDate}: ${d.isOff ? 'Día no laboral' : `${d.rate}%`}`}
                             className={`flex-1 flex flex-col justify-end items-center gap-1.5 group relative h-full ${d.isOff ? 'opacity-50' : ''}`}
                           >
                               <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-gray-400">
                                 {d.isOff ? '—' : `${d.rate}%`}
                               </span>
                               <div className="w-full bg-slate-100 dark:bg-gray-700 rounded-t-lg relative overflow-hidden flex-1 min-h-0">
                                   <div className={`absolute bottom-0 w-full transition-all duration-700 ${d.rate > 90 ? 'bg-indigo-500' : 'bg-amber-500'}`} style={{ height: `${d.rate}%` }}></div>
                               </div>
                               <span className={`text-[10px] font-bold uppercase ${d.isOff ? 'text-red-300' : 'text-slate-400'}`}>{d.label}</span>
                           </div>
                       ))}
                   </div>
               </Card>
               
               <Card title={sectionFilter ? `Detalle: ${sectionFilter}` : "Desglose por Sección"}>
                   <div className="p-4 space-y-4">
                       {sectionStats.length === 0 && <p className="text-center text-slate-400 py-4">No hay datos disponibles.</p>}
                       {sectionStats.map(s => {
                           const secColor = getSectionColor(s.name, sectionItems);
                           const belowTarget = s.rate < Math.round(systemParams.minAttendanceThreshold * 100);
                           return (
                           <div key={s.name}>
                               <div className="flex justify-between items-center text-sm mb-1">
                                   <span className="px-2.5 py-0.5 rounded-full text-xs font-bold border" style={getSectionBadgeStyle(secColor)}>
                                     {s.name}
                                   </span>
                                   <span className={`font-mono text-xs font-bold ${belowTarget ? 'text-amber-600' : 'text-slate-500 dark:text-gray-400'}`}>
                                     {s.present}/{s.total} ({s.rate}%)
                                   </span>
                               </div>
                               <div className="h-2.5 w-full bg-slate-100 dark:bg-gray-700 rounded-full overflow-hidden">
                                   <div className="h-full transition-all" style={{ width: `${s.rate}%`, backgroundColor: secColor }}></div>
                               </div>
                           </div>
                           );
                       })}
                   </div>
               </Card>
           </div>

           <div className="space-y-6">
               <Card title="Novedades Críticas (Hoy)" className="h-96 flex flex-col">
                   <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                       {criticalWorkers.length === 0 && <div className="text-center text-slate-400 py-10 flex flex-col items-center"><Icon name="check" className="w-8 h-8 mb-2 opacity-50"/>Sin novedades críticas.</div>}
                       {criticalWorkers.map(w => (
                           <div key={w.id} className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-gray-900/50 rounded-xl border border-slate-100 dark:border-gray-700">
                               <div className="w-10 h-10 rounded-full bg-white dark:bg-gray-800 flex items-center justify-center font-bold text-slate-400 dark:text-gray-300 overflow-hidden border border-slate-200 dark:border-gray-600">
                                   {w.photo ? <img src={w.photo} alt={w.name} className="w-full h-full object-cover"/> : (w.name[0] ?? '?')}
                               </div>
                               <div className="flex-1 min-w-0">
                                   <p className="font-bold text-sm truncate dark:text-white">{w.name}</p>
                                   <p className="text-xs text-slate-500">{w.section}</p>
                               </div>
                               <Badge className={w.category === 'ABSENT' ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-600'}>{w.statusLabel}</Badge>
                           </div>
                       ))}
                   </div>
               </Card>
               
               <Card title="Top Atrasos (Mes Actual)">
                   <div className="p-4 space-y-2">
                       {topLateWorkers.map((t, i) => (
                           <div key={i} className="flex justify-between items-center p-2 border-b border-slate-50 dark:border-gray-700 last:border-0">
                               <div className="flex items-center gap-2">
                                   <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${i===0?'bg-amber-100 text-amber-700': 'bg-slate-100 text-slate-500'}`}>#{i+1}</span>
                                   <span className="text-sm font-medium text-slate-600 dark:text-gray-300 truncate max-w-[120px]">{t.worker.name}</span>
                               </div>
                               <Badge className="bg-amber-50 text-amber-600">{t.count} veces</Badge>
                           </div>
                       ))}
                       {topLateWorkers.length === 0 && <p className="text-center text-slate-400 py-2">Sin atrasos registrados</p>}
                   </div>
               </Card>

               <Card title={`Sin Registro Hoy (${unmarkedCount})`}>
                   <div className="p-4 space-y-2 max-h-60 overflow-y-auto custom-scrollbar">
                       {unmarkedWorkers.slice(0, 12).map(w => (
                           <div key={w.id} className="flex justify-between items-center text-xs p-2 rounded-lg bg-slate-50 dark:bg-gray-900/40">
                               <span className="font-semibold text-slate-700 dark:text-gray-200 truncate">{w.name}</span>
                               <Badge>{w.section}</Badge>
                           </div>
                       ))}
                       {unmarkedWorkers.length === 0 && (
                           <p className="text-center text-emerald-600 text-xs font-semibold py-2">Toda la dotación tiene registro hoy.</p>
                       )}
                       {unmarkedWorkers.length > 12 && (
                           <p className="text-[11px] text-center text-slate-400">+{unmarkedWorkers.length - 12} más sin registro</p>
                       )}
                   </div>
               </Card>
           </div>
       </div>
    </div>
  );
};