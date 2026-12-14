import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { Card, Icon, Badge, BaseModal, Button, Toast, ConfirmationModal } from '../../components/common/UiComponents';
import { STATUS_CONFIG, APP_CONFIG } from '../../config/appConfig';
import { formatDateKey, isWeekend, isHoliday } from '../../utils/dateUtils';
import { AttendanceStatus, UserRole } from '../../types/domain';

export const AttendanceCalendar = () => {
  const { workers, attendance, markAttendance, user } = useApp();
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [month, setMonth] = useState(new Date());
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [tempStatus, setTempStatus] = useState<AttendanceStatus | null>(null);
  const [comment, setComment] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [toast, setToast] = useState<{msg: string, type: 'success'|'error'}|null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState<{isOpen: boolean, action: () => void} | null>(null);

  const activeWorkers = workers.filter(w => w.active);
  const selectedWorker = selectedWorkerId 
      ? activeWorkers.find(w => w.id === selectedWorkerId) || activeWorkers[0]
      : activeWorkers[0];

  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const validationWarning = useMemo(() => {
      if (!selectedWorker || !selectedDate || !tempStatus) return null;
      
      const isDayHoliday = isHoliday(selectedDate);
      const isDayWeekend = isWeekend(new Date(selectedDate));

      // Advertencia de Feriado/Fin de Semana
      if ((isDayHoliday || isDayWeekend) && tempStatus === AttendanceStatus.PRESENT) {
          return `📅 ADVERTENCIA: Día ${isDayHoliday ? 'Feriado' : 'Fin de Semana'}.`;
      }

      // Regla de Ausencias Consecutivas
      const config = STATUS_CONFIG[tempStatus];
      if (config.category === 'ABSENT') {
         let count = 1; 
         for(let i = 1; i <= 5; i++) {
             const d = new Date(selectedDate);
             d.setDate(d.getDate() - i);
             const key = formatDateKey(d);
             if (isWeekend(d) || isHoliday(key)) continue;

             if (attendance[selectedWorker.id]?.[key]?.status === AttendanceStatus.ABSENT) count++;
             else break;
         }
         if (count >= APP_CONFIG.businessRules.maxConsecutiveAbsences) 
             return `⚠️ ALERTA CRÍTICA: Alcanzará ${count} ausencias consecutivas.`;
      }
      return null;
  }, [selectedWorker, selectedDate, tempStatus, attendance]);

  const openModal = (dateKey: string) => {
      if (!canEdit) return;
      setSelectedDate(dateKey);
      const record = attendance[selectedWorker?.id || '']?.[dateKey];
      setTempStatus(record?.status || null);
      setComment(record?.comment || '');
      setValidationError(null);
      setIsModalOpen(true);
  };

  const executeSave = () => {
      if (!selectedWorker || !selectedDate) return;
      markAttendance(selectedWorker.id, selectedDate, tempStatus, comment);
      setToast({ msg: 'Asistencia guardada', type: 'success' });
      setTimeout(() => setToast(null), 3000);
      setIsModalOpen(false);
      setConfirmOverwrite(null);
  };

  const handleSaveAttempt = () => {
      if (!selectedWorker || !selectedDate) return;

      // Validaciones de Negocio
      if (tempStatus) {
          const category = STATUS_CONFIG[tempStatus].category;
          if (category === 'JUSTIFIED' || category === 'ABSENT' || category === 'LATE') {
              if (!comment || comment.trim().length < 5) {
                  setValidationError("Comentario obligatorio (min 5 chars).");
                  return;
              }
          }
      }

      // Conflicto (Sobreescritura)
      const currentRecord = attendance[selectedWorker.id]?.[selectedDate];
      if (currentRecord && tempStatus && currentRecord.status !== tempStatus) {
          setConfirmOverwrite({ isOpen: true, action: executeSave });
          return;
      }
      executeSave();
  };

  // Navegación de mes sin mutar el Date del estado (React no detecta mutaciones).
  const changeMonth = (delta: number) =>
      setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));

  // Navegación 1900-2050
  const changeYear = (delta: number) => {
      const newDate = new Date(month);
      const newYear = newDate.getFullYear() + delta;
      if (newYear >= 1900 && newYear <= 2050) {
          newDate.setFullYear(newYear);
          setMonth(newDate);
      }
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 h-[calc(100vh-140px)] relative animate-fadeIn">
       {toast && <div className="absolute top-4 right-4 z-50"><Toast message={toast.msg} type={toast.type} /></div>}
       
       {confirmOverwrite && (
           <ConfirmationModal 
              isOpen={confirmOverwrite.isOpen}
              title="⚠️ Sobreescribir"
              message="Ya existe registro. ¿Reemplazar?"
              onConfirm={confirmOverwrite.action}
              onCancel={() => setConfirmOverwrite(null)}
              type="warning"
           />
       )}
       
       <Card className="w-full lg:w-80 flex flex-col overflow-hidden h-full border-none shadow-lg shrink-0">
          <div className="p-4 bg-slate-50 dark:bg-gray-900/50 font-bold text-slate-500 uppercase text-xs tracking-wider border-b">
              Personal ({activeWorkers.length})
          </div>
          <div className="flex-1 overflow-y-auto scrollbar-thin">
             {activeWorkers.map(w => (
                <button key={w.id} onClick={() => setSelectedWorkerId(w.id)} 
                    className={`w-full p-3 text-left flex items-center gap-3 border-b hover:bg-indigo-50 dark:hover:bg-indigo-900/10 transition-colors relative
                    ${selectedWorker?.id === w.id ? 'bg-indigo-50 dark:bg-indigo-900/20' : 'border-slate-50 dark:border-gray-800'}`}>
                   {selectedWorker?.id === w.id && <div className="absolute left-0 top-0 bottom-0 w-1 bg-indigo-600"></div>}
                   <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center overflow-hidden border border-slate-300">
                       {w.photo ? <img src={w.photo} className="object-cover w-full h-full" /> : w.name[0]}
                   </div>
                   <div className="min-w-0">
                      <p className="font-bold text-sm truncate dark:text-gray-200">{w.name}</p>
                      <p className="text-xs text-slate-400">{w.section}</p>
                   </div>
                </button>
             ))}
          </div>
       </Card>

       <div className="flex-1 flex flex-col gap-4 overflow-y-auto">
          <Card className="p-4 flex flex-col sm:flex-row justify-between items-center sticky top-0 z-10 shadow-xs bg-white dark:bg-gray-800 gap-4">
             <div>
                 <h2 className="font-black text-xl dark:text-white flex items-center gap-2">
                     {selectedWorker ? selectedWorker.name : 'Seleccione...'}
                 </h2>
                 {selectedWorker && <Badge className="mt-1">{selectedWorker.shift}</Badge>}
             </div>
             
             <div className="flex flex-col items-center gap-2">
                 <div className="flex items-center gap-2 bg-slate-50 dark:bg-gray-900 p-1 rounded-xl">
                    <button onClick={() => changeMonth(-1)} className="p-2 hover:bg-white dark:hover:bg-gray-700 rounded-lg"><Icon name="chevronLeft" /></button>
                    <span className="font-bold min-w-[120px] text-center capitalize text-slate-800 dark:text-white">
                        {month.toLocaleDateString('es-ES', { month: 'long' })}
                    </span>
                    <button onClick={() => changeMonth(1)} className="p-2 hover:bg-white dark:hover:bg-gray-700 rounded-lg"><Icon name="chevronRight" /></button>
                 </div>
                 <div className="flex items-center gap-1 text-xs">
                     <button onClick={() => changeYear(-1)} className="px-2 py-1 hover:bg-slate-100 rounded">◀</button>
                     <span className="font-mono font-bold text-slate-600 dark:text-gray-400">{month.getFullYear()}</span>
                     <button onClick={() => changeYear(1)} className="px-2 py-1 hover:bg-slate-100 rounded">▶</button>
                 </div>
             </div>
          </Card>

          <div className="grid grid-cols-7 gap-2 sm:gap-3 px-1 pb-4">
             {['Do','Lu','Ma','Mi','Ju','Vi','Sa'].map(d => <div key={d} className="text-center font-bold text-slate-400 uppercase text-xs">{d}</div>)}
             
             {Array.from({ length: new Date(month.getFullYear(), month.getMonth(), 1).getDay() }).map((_, i) => <div key={`e-${i}`} />)}
             
             {days.map(d => {
                const date = new Date(month.getFullYear(), month.getMonth(), d);
                const dateKey = formatDateKey(date);
                const record = attendance[selectedWorker?.id || '']?.[dateKey];
                const config = record?.status ? STATUS_CONFIG[record.status] : null;
                const holiday = isHoliday(dateKey);
                const weekend = isWeekend(date);
                
                return (
                   <div key={d} onClick={() => openModal(dateKey)} 
                        className={`aspect-square rounded-xl border flex flex-col items-center justify-center relative group transition-all
                        ${canEdit ? 'cursor-pointer hover:shadow-md hover:scale-[1.02]' : ''}
                        ${config ? `${config.style.bg} ${config.style.border}` : (holiday) ? 'bg-red-50/50 border-red-100 dark:bg-red-900/10 dark:border-red-900/30' : weekend ? 'bg-slate-50 border-transparent opacity-60 dark:bg-gray-800/50' : 'bg-white border-slate-200 hover:border-indigo-300 dark:bg-gray-800 dark:border-gray-700'}
                        `}>
                      <span className={`font-black text-lg ${holiday ? 'text-red-500' : 'text-slate-700 dark:text-gray-300'}`}>{d}</span>
                      {config && <span className={`text-[9px] font-bold uppercase px-1 rounded ${config.style.text} ${config.style.bg}`}>{config.label}</span>}
                      {holiday && !config && <span className="text-[8px] font-bold text-red-400 uppercase mt-1">Feriado</span>}
                   </div>
                );
             })}
          </div>
       </div>

       <BaseModal 
         isOpen={isModalOpen} 
         onClose={() => setIsModalOpen(false)} 
         title={`Registro: ${selectedDate}`}
         footer={
             <div className="flex justify-between w-full">
                 <Button variant="danger" onClick={() => { setTempStatus(null); setComment(''); handleSaveAttempt(); }}>Borrar</Button>
                 <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
                    <Button onClick={handleSaveAttempt} icon="check" disabled={!!validationError}>Guardar</Button>
                 </div>
             </div>
         }
       >
          <div className="space-y-4">
              {validationWarning && <div className="p-3 bg-amber-50 text-amber-800 text-xs font-bold rounded-xl border border-amber-200 animate-pulse">{validationWarning}</div>}
              {validationError && <div className="p-3 bg-red-50 text-red-600 text-xs font-bold rounded-xl border border-red-200">{validationError}</div>}
              
              <div className="grid grid-cols-2 gap-3">
                 {Object.values(AttendanceStatus).map(st => {
                     const conf = STATUS_CONFIG[st];
                     return (
                         <button key={st} onClick={() => setTempStatus(st)}
                            className={`p-3 rounded-xl border-2 flex flex-col items-center gap-2 transition-all ${tempStatus === st ? `${conf.style.bg} ${conf.style.border} ring-2 ring-indigo-500` : 'border-slate-100 dark:border-gray-700 hover:bg-slate-50 dark:hover:bg-gray-700'}`}
                         >
                             <div className={`w-3 h-3 rounded-full ${conf.style.indicator}`}></div>
                             <span className="font-bold text-xs dark:text-gray-300">{conf.label}</span>
                         </button>
                     )
                 })}
              </div>

              <div className="pt-2">
                  <label className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">Observación</label>
                  <textarea 
                      className="w-full p-3 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none resize-none h-24"
                      placeholder="Motivo, número de licencia o comentario..."
                      value={comment}
                      onChange={e => { setComment(e.target.value); setValidationError(null); }}
                  />
              </div>
          </div>
       </BaseModal>
    </div>
  );
};