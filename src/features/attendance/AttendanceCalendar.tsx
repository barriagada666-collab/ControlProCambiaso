import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Icon, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG, STATUS_CONFIG } from '../../config/appConfig';
import { formatDateKey, isHoliday, isWeekend, parseDateKey } from '../../utils/dateUtils';
import { countConsecutiveAbsences } from '../../utils/statsUtils';
import { AttendanceStatus, UserRole } from '../../types/domain';
import { useToast } from '../../hooks/useToast';
import { AttendanceGantt } from './AttendanceGantt';

interface PendingConfirmation {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'danger' | 'warning' | 'info';
  action: () => void | Promise<void>;
}

const normalizeSearch = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export const AttendanceCalendar = () => {
  const { workers, attendance, markAttendance, user } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [workerSearch, setWorkerSearch] = useState('');
  const [month, setMonth] = useState(() => new Date());
  const [view, setView] = useState<'calendar' | 'gantt'>('calendar');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<AttendanceStatus | null>(null);
  const [comment, setComment] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);

  const activeWorkers = useMemo(() => workers.filter(w => w.active), [workers]);
  const visibleWorkers = useMemo(() => {
    const term = normalizeSearch(workerSearch);
    if (!term) return activeWorkers;
    return activeWorkers.filter(
      w =>
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        w.rut.toLowerCase().includes(term)
    );
  }, [activeWorkers, workerSearch]);

  const selectedWorker = useMemo(() => {
    if (activeWorkers.length === 0) return undefined;
    return activeWorkers.find(w => w.id === selectedWorkerId) ?? visibleWorkers[0] ?? activeWorkers[0];
  }, [activeWorkers, visibleWorkers, selectedWorkerId]);

  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const days = useMemo(() => Array.from({ length: daysInMonth }, (_, i) => i + 1), [daysInMonth]);
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const validationWarning = useMemo(() => {
    if (!selectedWorker || !selectedDate || !draftStatus) return null;
    const date = parseDateKey(selectedDate);
    if (!date) return null;

    const isDayHoliday = isHoliday(selectedDate);
    const isDayWeekend = isWeekend(date);
    if ((isDayHoliday || isDayWeekend) && draftStatus === AttendanceStatus.PRESENT) {
      return `📅 Advertencia: día ${isDayHoliday ? 'feriado' : 'de fin de semana'}.`;
    }

    const config = STATUS_CONFIG[draftStatus];
    if (config.category === 'ABSENT') {
      const count = countConsecutiveAbsences(attendance[selectedWorker.id], selectedDate, {
        assumeTargetAbsent: true,
        includeForward: true,
      });
      if (count >= APP_CONFIG.businessRules.maxConsecutiveAbsences) {
        return `⚠️ Alerta: alcanzará ${count} ausencias consecutivas.`;
      }
    }
    return null;
  }, [selectedWorker, selectedDate, draftStatus, attendance]);

  const openModal = (dateKey: string) => {
    if (!canEdit || !selectedWorker) return;
    const record = attendance[selectedWorker.id]?.[dateKey];
    setSelectedDate(dateKey);
    setDraftStatus(record?.status ?? null);
    setComment(record?.comment ?? '');
    setValidationError(null);
    setIsModalOpen(true);
  };

  const executeSave = async (status: AttendanceStatus | null, text: string) => {
    if (!selectedWorker || !selectedDate || isSaving) return;
    setIsSaving(true);
    try {
      const ok = await markAttendance(selectedWorker.id, selectedDate, status, text);
      if (!ok) {
        setValidationError('No se pudo guardar el registro. Revisa los datos o la conexión.');
        return;
      }
      showToast(status === null ? 'Registro eliminado' : 'Asistencia guardada', 'success');
      setIsModalOpen(false);
      setPendingConfirmation(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAttempt = () => {
    if (!selectedWorker || !selectedDate) return;
    const current = attendance[selectedWorker.id]?.[selectedDate];

    // Sin estado: solo tiene sentido si había un registro (borrar).
    if (draftStatus === null) {
      if (!current) {
        setValidationError('Selecciona un estado para guardar.');
        return;
      }
      setPendingConfirmation({
        isOpen: true,
        title: 'Eliminar registro',
        message: `¿Borrar el registro del ${selectedDate} para ${selectedWorker.name}?`,
        type: 'danger',
        action: () => executeSave(null, ''),
      });
      return;
    }

    const category = STATUS_CONFIG[draftStatus].category;
    // Ausente sin comentario = AS; con comentario = AC. Atraso y presente no lo exigen.
    if (category === 'JUSTIFIED' && comment.trim().length < 5) {
      setValidationError('Comentario obligatorio para licencias, permisos y vacaciones (mínimo 5 caracteres).');
      return;
    }

    if (current && current.status !== draftStatus) {
      setPendingConfirmation({
        isOpen: true,
        title: 'Sobreescribir registro',
        message: `Ya existe "${STATUS_CONFIG[current.status].label}". ¿Reemplazar por "${STATUS_CONFIG[draftStatus].label}"?`,
        type: 'warning',
        action: () => executeSave(draftStatus, comment),
      });
      return;
    }
    void executeSave(draftStatus, comment);
  };

  // Navegación sin mutar el Date del estado (React no detecta mutaciones).
  const changeMonth = (delta: number) =>
    setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));

  const changeYear = (delta: number) =>
    setMonth(prev => {
      const nextYear = prev.getFullYear() + delta;
      if (nextYear < 1900 || nextYear > 2050) return prev;
      return new Date(nextYear, prev.getMonth(), 1);
    });

  const currentRecord = selectedWorker && selectedDate ? attendance[selectedWorker.id]?.[selectedDate] : undefined;

  return (
    <div className="flex flex-col gap-4 h-[calc(100vh-140px)] relative animate-fadeIn">
      {toast && <div className="absolute top-4 right-4 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

      {pendingConfirmation && (
        <ConfirmationModal
          isOpen={pendingConfirmation.isOpen}
          title={pendingConfirmation.title}
          message={pendingConfirmation.message}
          type={pendingConfirmation.type}
          onConfirm={() => void pendingConfirmation.action()}
          onCancel={() => setPendingConfirmation(null)}
        />
      )}

      <div className="flex p-1 bg-slate-100 dark:bg-gray-900/50 rounded-xl self-start shrink-0">
        <button
          onClick={() => setView('calendar')}
          className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${view === 'calendar' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
        >
          Registro diario
        </button>
        <button
          onClick={() => setView('gantt')}
          className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${view === 'gantt' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
        >
          Carta Gantt
        </button>
      </div>

      {view === 'gantt' ? (
        <AttendanceGantt />
      ) : (
      <div className="flex flex-col lg:flex-row gap-6 flex-1 min-h-0">
      <Card className="w-full lg:w-80 flex flex-col overflow-hidden h-full border-none shadow-lg shrink-0">
        <div className="p-4 bg-slate-50 dark:bg-gray-900/50 border-b dark:border-gray-700 space-y-2">
          <div className="font-bold text-slate-500 uppercase text-xs tracking-wider">
            Personal ({visibleWorkers.length}/{activeWorkers.length})
          </div>
          <input
            type="search"
            value={workerSearch}
            onChange={e => setWorkerSearch(e.target.value)}
            placeholder="Filtrar trabajador…"
            aria-label="Filtrar trabajadores en calendario"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white outline-none focus:border-indigo-500"
          />
        </div>
        <div className="flex-1 overflow-y-auto">
          {visibleWorkers.length === 0 && (
            <p className="p-6 text-sm text-slate-400 text-center">No hay trabajadores coincidentes.</p>
          )}
          {visibleWorkers.map(worker => (
            <button
              key={worker.id}
              onClick={() => setSelectedWorkerId(worker.id)}
              className={`w-full p-3 text-left flex items-center gap-3 border-b border-slate-50 dark:border-gray-800 hover:bg-indigo-50 dark:hover:bg-indigo-900/10 transition-colors relative ${selectedWorker?.id === worker.id ? 'bg-indigo-50 dark:bg-indigo-900/20' : ''}`}
            >
              {selectedWorker?.id === worker.id && <div className="absolute left-0 top-0 bottom-0 w-1 bg-indigo-600" />}
              <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center overflow-hidden border border-slate-300 shrink-0">
                {worker.photo
                  ? <img src={worker.photo} alt={worker.name} className="object-cover w-full h-full" />
                  : <span className="font-bold text-slate-500">{worker.name[0] ?? '?'}</span>}
              </div>
              <div className="min-w-0">
                <p className="font-bold text-sm truncate dark:text-gray-200">{worker.name}</p>
                <p className="text-xs text-slate-400">{worker.section}</p>
              </div>
            </button>
          ))}
        </div>
      </Card>

      <div className="flex-1 flex flex-col gap-4 overflow-y-auto">
        <Card className="p-4 flex flex-col sm:flex-row justify-between items-center sticky top-0 z-10 shadow-xs bg-white dark:bg-gray-800 gap-4">
          <div>
            <h2 className="font-black text-xl dark:text-white flex items-center gap-2">
              {selectedWorker ? selectedWorker.name : 'Seleccione un trabajador'}
            </h2>
            {selectedWorker && <Badge className="mt-1">{selectedWorker.shift}</Badge>}
          </div>

          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-gray-900 p-1 rounded-xl">
              <button onClick={() => changeMonth(-1)} className="p-2 hover:bg-white dark:hover:bg-gray-700 rounded-lg" aria-label="Mes anterior">
                <Icon name="chevronLeft" />
              </button>
              <span className="font-bold min-w-[120px] text-center capitalize text-slate-800 dark:text-white">
                {month.toLocaleDateString('es-ES', { month: 'long' })}
              </span>
              <button onClick={() => changeMonth(1)} className="p-2 hover:bg-white dark:hover:bg-gray-700 rounded-lg" aria-label="Mes siguiente">
                <Icon name="chevronRight" />
              </button>
            </div>
            <div className="flex items-center gap-1 text-xs">
              <button onClick={() => changeYear(-1)} className="px-2 py-1 hover:bg-slate-100 dark:hover:bg-gray-700 rounded" aria-label="Año anterior">◀</button>
              <span className="font-mono font-bold text-slate-600 dark:text-gray-400">{year}</span>
              <button onClick={() => changeYear(1)} className="px-2 py-1 hover:bg-slate-100 dark:hover:bg-gray-700 rounded" aria-label="Año siguiente">▶</button>
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-7 gap-2 sm:gap-3 px-1 pb-4">
          {['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa'].map(day => (
            <div key={day} className="text-center font-bold text-slate-400 uppercase text-xs">{day}</div>
          ))}

          {Array.from({ length: new Date(year, monthIndex, 1).getDay() }).map((_, i) => (
            <div key={`empty-${i}`} />
          ))}

          {days.map(day => {
            const date = new Date(year, monthIndex, day);
            const dateKey = formatDateKey(date);
            const record = selectedWorker ? attendance[selectedWorker.id]?.[dateKey] : undefined;
            const config = record?.status ? STATUS_CONFIG[record.status] : null;
            const holiday = isHoliday(dateKey);
            const weekend = isWeekend(date);
            const clickable = canEdit && !!selectedWorker;

            return (
              <div
                key={day}
                onClick={() => openModal(dateKey)}
                onKeyDown={event => {
                  if (!clickable) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openModal(dateKey);
                  }
                }}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : -1}
                aria-label={`${dateKey}${config ? `, ${config.label}` : ''}${holiday ? ', feriado' : ''}`}
                className={`aspect-square rounded-xl border flex flex-col items-center justify-center relative group transition-all outline-none focus-visible:ring-2 focus-visible:ring-indigo-500
                  ${clickable ? 'cursor-pointer hover:shadow-md hover:scale-[1.02]' : ''}
                  ${config
                    ? `${config.style.bg} ${config.style.border}`
                    : holiday
                      ? 'bg-red-50/50 border-red-100 dark:bg-red-900/10 dark:border-red-900/30'
                      : weekend
                        ? 'bg-slate-50 border-transparent opacity-60 dark:bg-gray-800/50'
                        : 'bg-white border-slate-200 hover:border-indigo-300 dark:bg-gray-800 dark:border-gray-700'}`}
              >
                <span className={`font-black text-lg ${holiday ? 'text-red-500' : 'text-slate-700 dark:text-gray-300'}`}>{day}</span>
                {config && <span className={`text-[9px] font-bold uppercase px-1 rounded ${config.style.text} ${config.style.bg}`}>{config.label}</span>}
                {holiday && !config && <span className="text-[8px] font-bold text-red-400 uppercase mt-1">Feriado</span>}
              </div>
            );
          })}
        </div>
      </div>
      </div>
      )}

      <BaseModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={`Registro: ${selectedDate ?? ''}`}
        footer={
          <div className="flex justify-between w-full">
            <Button
              variant="danger"
              onClick={() => {
                if (!currentRecord) return;
                setValidationError(null);
                setPendingConfirmation({
                  isOpen: true,
                  title: 'Eliminar registro',
                  message: `¿Borrar el registro del ${selectedDate} para ${selectedWorker?.name}?`,
                  type: 'danger',
                  action: () => executeSave(null, ''),
                });
              }}
              disabled={!currentRecord || isSaving}
            >
              Borrar
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setIsModalOpen(false)} disabled={isSaving}>Cancelar</Button>
              <Button onClick={handleSaveAttempt} icon="check" isLoading={isSaving}>Guardar</Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {validationWarning && <div className="p-3 bg-amber-50 text-amber-800 text-xs font-bold rounded-xl border border-amber-200 animate-pulse">{validationWarning}</div>}
          {validationError && <div className="p-3 bg-red-50 text-red-600 text-xs font-bold rounded-xl border border-red-200">{validationError}</div>}

          <div className="grid grid-cols-2 gap-3">
            {Object.values(AttendanceStatus).map(status => {
              const config = STATUS_CONFIG[status];
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => { setDraftStatus(status); setValidationError(null); }}
                  aria-pressed={draftStatus === status}
                  className={`p-3 rounded-xl border-2 flex flex-col items-center gap-2 transition-all ${draftStatus === status ? `${config.style.bg} ${config.style.border} ring-2 ring-indigo-500` : 'border-slate-100 dark:border-gray-700 hover:bg-slate-50 dark:hover:bg-gray-700'}`}
                >
                  <div className={`w-3 h-3 rounded-full ${config.style.indicator}`} />
                  <span className="font-bold text-xs dark:text-gray-300">{config.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-2">
            <label htmlFor="attendance-comment" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">Observación</label>
            <textarea
              id="attendance-comment"
              className="w-full p-3 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none resize-none h-24"
              placeholder="Observación: en Ausente marca AC; en Presente marca PP…"
              maxLength={APP_CONFIG.limits.maxCommentLength}
              value={comment}
              onChange={event => { setComment(event.target.value); setValidationError(null); }}
            />
            <p className="text-[10px] text-slate-400 text-right">{comment.length}/{APP_CONFIG.limits.maxCommentLength}</p>
          </div>
        </div>
      </BaseModal>
    </div>
  );
};
