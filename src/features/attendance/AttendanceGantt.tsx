import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Icon } from '../../components/common/UiComponents';
import { formatDateKey, isHoliday, isWeekend } from '../../utils/dateUtils';
import { GANTT_MARK_ORDER, GANTT_TYPES, groupWorkersBySection, resolveGanttMark } from './ganttUtils';

const WEEKDAY_SHORT = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];

export const AttendanceGantt = () => {
  const { workers, attendance } = useApp();
  const [month, setMonth] = useState(() => new Date());
  const [sectionFilter, setSectionFilter] = useState('');

  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const days = useMemo(
    () => Array.from({ length: daysInMonth }, (_, i) => i + 1),
    [daysInMonth]
  );
  const todayKey = formatDateKey(new Date());

  const groups = useMemo(
    () => groupWorkersBySection(workers, sectionFilter),
    [workers, sectionFilter]
  );
  const totalWorkers = groups.reduce((total, group) => total + group.workers.length, 0);

  const sectionOptions = useMemo(
    () => [...new Set(workers.map(w => w.section).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')),
    [workers]
  );

  const changeMonth = (delta: number) => {
    setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  return (
    <div className="flex flex-col gap-4 min-h-0 flex-1">
      {/* Controles */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-gray-800 p-3 rounded-2xl border border-slate-100 dark:border-gray-700 shadow-xs shrink-0">
        <div className="flex items-center gap-2">
          <button onClick={() => changeMonth(-1)} aria-label="Mes anterior" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-gray-700 text-slate-500">
            <Icon name="chevronLeft" className="w-5 h-5" />
          </button>
          <span className="font-black capitalize min-w-[150px] text-center dark:text-white">
            {month.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}
          </span>
          <button onClick={() => changeMonth(1)} aria-label="Mes siguiente" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-gray-700 text-slate-500">
            <Icon name="chevronRight" className="w-5 h-5" />
          </button>
          <button onClick={() => setMonth(new Date())} className="text-xs font-bold px-3 py-2 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-100 dark:bg-indigo-900/30 dark:text-indigo-300">
            Hoy
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="gantt-section" className="text-xs font-bold text-slate-500">Sección:</label>
          <select
            id="gantt-section"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm"
            value={sectionFilter}
            onChange={event => setSectionFilter(event.target.value)}
          >
            <option value="">Todas</option>
            {sectionOptions.map(section => <option key={section} value={section}>{section}</option>)}
          </select>
          <span className="text-xs text-slate-500">{totalWorkers} trabajador{totalWorkers === 1 ? '' : 'es'}</span>
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex flex-wrap gap-x-4 gap-y-2 items-center bg-white dark:bg-gray-800 p-3 rounded-2xl border border-slate-100 dark:border-gray-700 shadow-xs shrink-0">
        {GANTT_MARK_ORDER.map(mark => (
          <span key={mark} className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-gray-300">
            <span className={`w-5 h-5 rounded flex items-center justify-center text-[9px] font-black ${GANTT_TYPES[mark].cell}`}>
              {mark === 'P' ? '✓' : mark}
            </span>
            {GANTT_TYPES[mark].label}
          </span>
        ))}
      </div>

      {/* Tabla */}
      <div className="flex-1 min-h-0 overflow-auto rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-xs">
        {groups.length === 0 ? (
          <div className="p-10 text-center text-slate-400 text-sm">No hay trabajadores activos para mostrar.</div>
        ) : (
          <table className="border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-30 bg-white dark:bg-gray-800 text-left px-3 py-2 border-b border-r border-slate-200 dark:border-gray-700 min-w-[190px] max-w-[190px]">
                  <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">Trabajador</span>
                </th>
                {days.map(day => {
                  const date = new Date(year, monthIndex, day);
                  const dateKey = formatDateKey(date);
                  const weekend = isWeekend(date);
                  const holiday = isHoliday(dateKey);
                  const isToday = dateKey === todayKey;
                  const background = isToday
                    ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200'
                    : holiday
                      ? 'bg-red-50 text-red-500 dark:bg-red-900/20 dark:text-red-300'
                      : weekend
                        ? 'bg-slate-100 text-slate-400 dark:bg-gray-700/60 dark:text-gray-400'
                        : 'bg-white text-slate-500 dark:bg-gray-800 dark:text-gray-300';
                  return (
                    <th
                      key={day}
                      scope="col"
                      title={dateKey}
                      className={`sticky top-0 z-20 w-9 min-w-9 h-12 border-b border-r border-slate-200 dark:border-gray-700 text-center ${background}`}
                    >
                      <div className="text-[11px] font-black leading-none">{day}</div>
                      <div className="text-[9px] uppercase mt-0.5">{WEEKDAY_SHORT[date.getDay()]}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {groups.map(group => (
                <React.Fragment key={group.section}>
                  <tr>
                    <td colSpan={days.length + 1} className="bg-indigo-50/80 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 font-black text-[11px] uppercase tracking-wide px-3 py-2 border-b border-indigo-100 dark:border-indigo-900/40">
                      {group.section} · {group.workers.length} trabajador{group.workers.length === 1 ? '' : 'es'}
                    </td>
                  </tr>
                  {group.workers.map(worker => {
                    const records = attendance[worker.id] ?? {};
                    return (
                      <tr key={worker.id} className="group">
                        <th scope="row" className="sticky left-0 z-10 bg-white dark:bg-gray-800 text-left px-3 py-2 border-b border-r border-slate-100 dark:border-gray-700 min-w-[190px] max-w-[190px]">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-gray-700 overflow-hidden flex items-center justify-center text-xs font-bold text-slate-500 shrink-0">
                              {worker.photo
                                ? <img src={worker.photo} alt="" className="w-full h-full object-cover" />
                                : (worker.name[0] ?? '?')}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-700 dark:text-gray-200 truncate">{worker.name}</p>
                              <p className="text-[10px] text-slate-400 font-mono truncate">{worker.rut}</p>
                            </div>
                          </div>
                        </th>
                        {days.map(day => {
                          const date = new Date(year, monthIndex, day);
                          const dateKey = formatDateKey(date);
                          const weekend = isWeekend(date);
                          const holiday = isHoliday(dateKey);
                          const record = records[dateKey];
                          const mark = resolveGanttMark(record);
                          const config = mark ? GANTT_TYPES[mark] : null;
                          const emptyBackground = holiday
                            ? 'bg-red-50/60 dark:bg-red-900/10'
                            : weekend
                              ? 'bg-slate-50 dark:bg-gray-800/60'
                              : 'bg-white dark:bg-gray-800';
                          const label = `${worker.name} · ${dateKey} · ${config ? config.label : 'Sin registro'}`;
                          return (
                            <td
                              key={day}
                              title={record?.comment ? `${label} · ${record.comment}` : label}
                              aria-label={label}
                              className={`w-9 min-w-9 h-9 text-center font-black text-[10px] border-b border-r border-slate-100 dark:border-gray-700/60 ${config ? config.cell : emptyBackground}`}
                            >
                              {mark === 'P' ? '✓' : mark ?? ''}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
