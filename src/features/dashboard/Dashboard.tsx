import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Card, Icon, Button, Badge, Toast } from '../../components/common/UiComponents';
import { formatDateKey } from '../../utils/dateUtils';
import { generatePDFReport } from '../../services/pdfExportService';
import { logEvent } from '../../utils/logger';
import { 
  calculateDailyOverview, 
  calculateWeeklyStats, 
  calculateTopLateWorkers
} from '../../utils/statsUtils';
import { useToast } from '../../hooks/useToast';

export const Dashboard = () => {
  const { workers, attendance, user, sections } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const [sectionFilter, setSectionFilter] = useState<string | null>(null);
  
  const todayKey = useMemo(() => formatDateKey(new Date()), []);

  // Cálculo diario optimizado con filtro de sección
  const { stats: dailyStats, sections: sectionStats, criticalWorkers, isDayHoliday } = useMemo(() => {
    return calculateDailyOverview(workers, attendance, todayKey, sectionFilter);
  }, [workers, attendance, todayKey, sectionFilter]);

  const weeklyStats = useMemo(() => {
    return calculateWeeklyStats(workers, attendance, sectionFilter);
  }, [workers, attendance, sectionFilter]);

  const topLateWorkers = useMemo(() => {
    return calculateTopLateWorkers(workers, attendance, sectionFilter);
  }, [workers, attendance, sectionFilter]);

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

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
       {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}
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
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs"
                value={sectionFilter || ''}
                onChange={(e) => setSectionFilter(e.target.value || null)}
              >
                <option value="">Todas las Secciones</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <Button onClick={() => void handleExportPDF()} icon="upload" className="shadow-lg shadow-indigo-500/20">Exportar</Button>
           </div>
       </div>

       {/* KPI Cards Row */}
       <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
           <Card className="p-5 border-l-4 border-indigo-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Dotación</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.totalWorkers}</h3>
                       <span className="text-xs font-medium text-slate-500">Filtrado por sección</span>
                   </div>
                   <Icon name="users" className="text-indigo-200 w-8 h-8" />
               </div>
           </Card>
           <Card className="p-5 border-l-4 border-emerald-500">
               <div className="flex justify-between items-start">
                   <div>
                       <p className="text-xs font-bold text-slate-400 uppercase">Asistencia</p>
                       <h3 className="text-3xl font-black text-slate-800 dark:text-white">{dailyStats.attendanceRate}%</h3>
                       <span className="text-xs font-bold text-emerald-600">{dailyStats.presentCount} Presentes</span>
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
                       <span className="text-xs font-bold text-red-500">No Justificadas</span>
                   </div>
                   <Icon name="bell" className="text-red-200 w-8 h-8" />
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
                       {sectionStats.map(s => (
                           <div key={s.name}>
                               <div className="flex justify-between text-sm mb-1">
                                   <span className="font-bold text-slate-700 dark:text-gray-300">{s.name}</span>
                                   <span className="font-mono text-slate-500 dark:text-gray-400">{s.present}/{s.total} ({s.rate}%)</span>
                               </div>
                               <div className="h-2 w-full bg-slate-100 dark:bg-gray-700 rounded-full overflow-hidden">
                                   <div className={`h-full ${s.rate >= 90 ? 'bg-emerald-500' : s.rate >= 75 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${s.rate}%` }}></div>
                               </div>
                           </div>
                       ))}
                   </div>
               </Card>
           </div>

           <div className="space-y-6">
               <Card title="Novedades Críticas (Hoy)" className="h-96 flex flex-col">
                   <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                       {criticalWorkers.length === 0 && <div className="text-center text-slate-400 py-10 flex flex-col items-center"><Icon name="check" className="w-8 h-8 mb-2 opacity-50"/>Sin novedades críticas.</div>}
                       {criticalWorkers.map(w => (
                           <div key={w.id} className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-gray-900/50 rounded-xl border border-slate-100 dark:border-gray-700">
                               <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center font-bold text-slate-400 overflow-hidden border border-slate-200">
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
           </div>
       </div>
    </div>
  );
};