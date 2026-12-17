import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Button, Icon } from '../../components/common/UiComponents';
import { classifyAttendanceRecord, getSelectableCatalogItems } from '../../domain/attendanceCatalog';
import { downloadXlsxWorkbook } from '../../services/excelExportService';
import { RotatingShiftCode, UserRole, WorkScheduleCode } from '../../types/domain';
import { formatDateKey, isWeekend } from '../../utils/dateUtils';
import { getOfficialHolidayInfo } from '../../utils/holidaysUtils';
import { resolveWorkerDaySchedule, ROTATING_SHIFT_CODES, SCHEDULE_LABELS } from '../../utils/scheduleEngine';
import { getSectionColor } from '../../utils/sectionColors';
import {
  GANTT_MARK_ORDER,
  GANTT_TYPES,
  groupWorkersAdvanced,
  resolveGanttCellVisual,
  resolveGanttMark,
} from './ganttUtils';

const WEEKDAY_SHORT = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];
const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const escapeCsv = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

interface AttendanceGanttProps {
  canEdit?: boolean;
  onCellClick?: (workerId: string, dateKey: string) => void;
}

export const AttendanceGantt: React.FC<AttendanceGanttProps> = ({ canEdit = false, onCellClick }) => {
  const { user, workers, attendance, catalog, sectionItems, planning } = useApp();
  const isViewer = user?.role === UserRole.VIEWER;
  const [month, setMonth] = useState(() => new Date());
  const [sectionFilter, setSectionFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [scheduleFilter, setScheduleFilter] = useState<'' | WorkScheduleCode>('');
  const [rotShiftFilter, setRotShiftFilter] = useState<'' | 'NONE' | RotatingShiftCode>('');
  const [statusFilter, setStatusFilter] = useState('');
  const [groupBy, setGroupBy] = useState<'section' | 'department'>('section');
  const [search, setSearch] = useState('');

  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const todayKey = formatDateKey(new Date());
  const monthPrefix = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

  const selectableCatalog = useMemo(() => getSelectableCatalogItems(catalog), [catalog]);
  const catalogByCode = useMemo(
    () => new Map(catalog.map(c => [c.code, c])),
    [catalog]
  );

  // Precalcula los metadatos de los días una vez por mes (incluye feriados oficiales desde BD).
  const dayMeta = useMemo(() => {
    const count = new Date(year, monthIndex + 1, 0).getDate();
    return Array.from({ length: count }, (_, i) => {
      const day = i + 1;
      const date = new Date(year, monthIndex, day);
      const dateKey = formatDateKey(date);
      const weekend = isWeekend(date);
      const holidayInfo = getOfficialHolidayInfo(dateKey, planning.holidays);
      const holiday = Boolean(holidayInfo);
      const isToday = dateKey === todayKey;
      const headerBg = isToday
        ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200'
        : holiday
          ? 'bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-300'
          : weekend
            ? 'bg-slate-100 text-slate-400 dark:bg-gray-700/60 dark:text-gray-400'
            : 'bg-white text-slate-500 dark:bg-gray-800 dark:text-gray-300';
      const emptyBg = holiday
        ? 'bg-red-50/60 dark:bg-red-900/10'
        : weekend
          ? 'bg-slate-50 dark:bg-gray-800/60'
          : 'bg-white dark:bg-gray-800';
      return {
        day,
        dateKey,
        weekdayShort: WEEKDAY_SHORT[date.getDay()],
        holidayInfo,
        headerBg,
        emptyBg,
      };
    });
  }, [year, monthIndex, todayKey, planning.holidays]);

  const filteredAllowedIds = useMemo(() => {
    const hasFilter = Boolean(statusFilter || scheduleFilter || rotShiftFilter);
    if (!hasFilter) return undefined;
    const matched = new Set<string>();
    for (const w of workers) {
      if (!w.active) continue;
      if (scheduleFilter) {
        const wSched = w.scheduleCode ?? (w.shift === 'Noche' ? 'NOCHE' : w.shift === 'Tarde' ? 'TARDE' : 'MANANA');
        if (wSched !== scheduleFilter) continue;
      }
      if (rotShiftFilter === 'NONE' && w.rotatingShiftCode) continue;
      if (rotShiftFilter && rotShiftFilter !== 'NONE' && w.rotatingShiftCode !== rotShiftFilter) continue;
      if (statusFilter) {
        const recs = attendance[w.id];
        if (!recs) continue;
        let hit = false;
        for (const dk in recs) {
          if (!dk.startsWith(monthPrefix)) continue;
          const r = recs[dk];
          const cls = classifyAttendanceRecord(r, catalog);
          if (cls.code === statusFilter || r.typeCode === statusFilter || r.status === statusFilter) {
            hit = true;
            break;
          }
        }
        if (!hit) continue;
      }
      matched.add(w.id);
    }
    return matched;
  }, [statusFilter, scheduleFilter, rotShiftFilter, workers, attendance, monthPrefix, catalog]);

  const groups = useMemo(
    () => groupWorkersAdvanced(workers, { groupBy, sectionFilter, departmentFilter, search, allowedWorkerIds: filteredAllowedIds }),
    [workers, groupBy, sectionFilter, departmentFilter, search, filteredAllowedIds]
  );

  const visibleWorkers = useMemo(() => groups.flatMap(g => g.workers), [groups]);
  const totalWorkers = visibleWorkers.length;

  const sectionOptions = useMemo(
    () => [...new Set(workers.filter(w => w.active).map(w => w.section).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')),
    [workers]
  );
  const departmentOptions = useMemo(
    () => [...new Set(workers.filter(w => w.active).map(w => w.department?.trim() || 'Sin departamento'))].sort((a, b) => a.localeCompare(b, 'es')),
    [workers]
  );

  const yearOptions = useMemo(() => {
    const base = new Date().getFullYear();
    return [base - 2, base - 1, base, base + 1, base + 2];
  }, []);

  // Totales diarios por columna usando clasificación centralizada (LIB/PE/PC no cuentan como inasistencia)
  const dailyTotals = useMemo(() => {
    return dayMeta.map(meta => {
      let present = 0;
      let absences = 0;
      for (const w of visibleWorkers) {
        const rec = attendance[w.id]?.[meta.dateKey];
        if (!rec) continue;
        const cls = classifyAttendanceRecord(rec, catalog);
        if (cls.isAttendance) present++;
        else if (cls.countsAsAbsence) absences++;
      }
      return { dateKey: meta.dateKey, present, incidents: absences, marked: present + absences };
    });
  }, [dayMeta, visibleWorkers, attendance, catalog]);

  const changeMonth = (delta: number) => {
    setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  const handleExportGanttCsv = () => {
    const header = ['Sección', 'Departamento', 'Jornada', 'Turno', 'RUT', 'Trabajador', ...dayMeta.map(m => m.dateKey), 'Presentes', 'Atrasos', 'Ausencias', 'Libres', 'Justificados'].join(',');
    const lines: string[] = [];
    for (const group of groups) {
      for (const worker of group.workers) {
        const records = attendance[worker.id] ?? {};
        let p = 0; let at = 0; let aus = 0; let lib = 0; let just = 0;
        const cells = dayMeta.map(m => {
          const mark = resolveGanttMark(records[m.dateKey]);
          const vis = resolveGanttCellVisual(records[m.dateKey], catalogByCode);
          if (mark === 'P' || mark === 'PP') p++;
          else if (mark === 'AT') at++;
          else if (mark === 'AS' || mark === 'AC') aus++;
          else if (mark === 'LIB') lib++;
          else if (mark === 'LIC' || mark === 'VAC' || mark === 'PE' || mark === 'PC') just++;
          return vis ? (vis.shortCode === '✓' ? 'P' : vis.shortCode) : '';
        });
        lines.push([escapeCsv(worker.section), escapeCsv(worker.department ?? ''), escapeCsv(worker.shift), escapeCsv(worker.rotatingShiftCode ? `Turno ${worker.rotatingShiftCode}` : ''), escapeCsv(worker.rut), escapeCsv(worker.name), ...cells, p, at, aus, lib, just].join(','));
      }
    }
    const blob = new Blob([`\uFEFF${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Carta_Gantt_${monthPrefix}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportGanttXlsx = () => {
    const headers = ['Sección', 'Departamento', 'Jornada', 'Turno', 'RUT', 'Trabajador', ...dayMeta.map(m => `${m.day} ${m.weekdayShort}`), 'Presentes', 'Atrasos', 'Ausencias', 'Libres', 'Justificados'];
    const rows: (string | number)[][] = [];
    for (const group of groups) {
      for (const worker of group.workers) {
        const records = attendance[worker.id] ?? {};
        let p = 0; let at = 0; let aus = 0; let lib = 0; let just = 0;
        const cells = dayMeta.map(m => {
          const mark = resolveGanttMark(records[m.dateKey]);
          const vis = resolveGanttCellVisual(records[m.dateKey], catalogByCode);
          if (mark === 'P' || mark === 'PP') p++;
          else if (mark === 'AT') at++;
          else if (mark === 'AS' || mark === 'AC') aus++;
          else if (mark === 'LIB') lib++;
          else if (mark === 'LIC' || mark === 'VAC' || mark === 'PE' || mark === 'PC') just++;
          return vis ? (vis.shortCode === '✓' ? 'P' : vis.shortCode) : '';
        });
        rows.push([worker.section, worker.department ?? '', worker.shift, worker.rotatingShiftCode ? `Turno ${worker.rotatingShiftCode}` : '', worker.rut, worker.name, ...cells, p, at, aus, lib, just]);
      }
    }
    downloadXlsxWorkbook(`Carta_Gantt_${monthPrefix}.xlsx`, [
      { name: `Gantt ${monthPrefix}`, headers, rows },
    ]);
  };

  const extraActiveCatalog = useMemo(
    () => selectableCatalog.filter(c => !(GANTT_MARK_ORDER as readonly string[]).includes(c.code)),
    [selectableCatalog]
  );

  return (
    <div className="flex flex-col gap-3 min-h-0 flex-1">
      {/* Barra de controles */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-gray-800 p-3 rounded-2xl border border-slate-100 dark:border-gray-700 shadow-xs shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => changeMonth(-1)} aria-label="Mes anterior" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-gray-700 text-slate-500">
            <Icon name="chevronLeft" className="w-5 h-5" />
          </button>
          <select
            aria-label="Mes"
            value={monthIndex}
            onChange={e => setMonth(new Date(year, Number(e.target.value), 1))}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
          >
            {MONTHS_ES.map((mName, idx) => <option key={idx} value={idx}>{mName}</option>)}
          </select>
          <select
            aria-label="Año"
            value={year}
            onChange={e => setMonth(new Date(Number(e.target.value), monthIndex, 1))}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
          >
            {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button onClick={() => changeMonth(1)} aria-label="Mes siguiente" className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-gray-700 text-slate-500">
            <Icon name="chevronRight" className="w-5 h-5" />
          </button>
          <button onClick={() => setMonth(new Date())} className="text-xs font-bold px-3 py-2 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-100 dark:bg-indigo-900/30 dark:text-indigo-300">
            Hoy
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar trabajador / RUT..."
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-900 dark:text-white text-xs w-44"
          />
          <select
            aria-label="Filtrar por sección"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs"
            value={sectionFilter}
            onChange={event => setSectionFilter(event.target.value)}
          >
            <option value="">Sección: Todas</option>
            {sectionOptions.map(section => <option key={section} value={section}>{section}</option>)}
          </select>
          <select
            aria-label="Filtrar por departamento"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs"
            value={departmentFilter}
            onChange={event => setDepartmentFilter(event.target.value)}
          >
            <option value="">Depto: Todos</option>
            {departmentOptions.map(dep => <option key={dep} value={dep}>{dep}</option>)}
          </select>
          <select
            aria-label="Filtrar por jornada"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs"
            value={scheduleFilter}
            onChange={event => setScheduleFilter(event.target.value as '' | WorkScheduleCode)}
          >
            <option value="">Jornada: Todas</option>
            <option value="MANANA">Mañana</option>
            <option value="TARDE">Tarde</option>
            <option value="NOCHE">Noche</option>
          </select>
          <select
            aria-label="Filtrar por turno rotativo"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs"
            value={rotShiftFilter}
            onChange={event => setRotShiftFilter(event.target.value as '' | 'NONE' | RotatingShiftCode)}
          >
            <option value="">Turno: Todos</option>
            <option value="NONE">Sin turno</option>
            {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
          </select>
          <select
            aria-label="Filtrar por novedad"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs"
            value={statusFilter}
            onChange={event => setStatusFilter(event.target.value)}
          >
            <option value="">Novedad: Todas</option>
            {selectableCatalog.map(c => (
              <option key={c.code} value={c.code}>{c.shortCode} — {c.name}</option>
            ))}
          </select>
          <select
            aria-label="Agrupar por"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs"
            value={groupBy}
            onChange={e => setGroupBy(e.target.value as 'section' | 'department')}
          >
            <option value="section">Agrupar: Sección</option>
            <option value="department">Agrupar: Departamento</option>
          </select>
          <span className="text-xs text-slate-500">{totalWorkers} trab.</span>
          {totalWorkers > 0 && (
            <>
              <Button size="sm" variant="secondary" onClick={handleExportGanttCsv} icon="download">CSV</Button>
              <Button size="sm" variant="soft" onClick={handleExportGanttXlsx} icon="download">XLSX</Button>
            </>
          )}
        </div>
      </div>

      {/* Leyenda dinámica */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 items-center bg-white dark:bg-gray-800 px-3 py-2 rounded-2xl border border-slate-100 dark:border-gray-700 shadow-xs shrink-0">
        {GANTT_MARK_ORDER.map(mark => (
          <span key={mark} className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-gray-300">
            <span className={`w-5 h-5 rounded flex items-center justify-center text-[9px] font-black ${GANTT_TYPES[mark].cell}`}>
              {mark === 'P' ? '✓' : mark}
            </span>
            {GANTT_TYPES[mark].label}
          </span>
        ))}
        {extraActiveCatalog.map(cat => (
          <span key={cat.code} className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-gray-300">
            <span className="px-1.5 h-5 rounded flex items-center justify-center text-[9px] font-black text-white" style={{ backgroundColor: cat.color }}>
              {cat.shortCode}
            </span>
            {cat.name}
          </span>
        ))}
      </div>

      {/* Tabla Carta Gantt */}
      <div className="flex-1 min-h-0 overflow-auto rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-xs">
        {groups.length === 0 ? (
          <div className="p-10 text-center text-slate-400 text-sm">No hay trabajadores activos para mostrar con los filtros aplicados.</div>
        ) : (
          <table className="border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-30 bg-white dark:bg-gray-800 text-left px-3 py-2 border-b border-r border-slate-200 dark:border-gray-700 min-w-[205px] max-w-[205px]">
                  <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">Trabajador</span>
                </th>
                {dayMeta.map(meta => (
                  <th
                    key={meta.day}
                    scope="col"
                    title={meta.holidayInfo ? `${meta.dateKey} · ${meta.holidayInfo.name}${meta.holidayInfo.irrenunciable ? ' (Irrenunciable Ley 19.973)' : ''}` : meta.dateKey}
                    className={`sticky top-0 z-20 w-9 min-w-9 h-12 border-b border-r border-slate-200 dark:border-gray-700 text-center ${meta.headerBg}`}
                  >
                    <div className="text-[11px] font-black leading-none">{meta.day}</div>
                    <div className="text-[9px] uppercase mt-0.5">{meta.holidayInfo ? 'FER' : meta.weekdayShort}</div>
                  </th>
                ))}
                <th scope="col" title="Presentes (P + PP)" className="sticky top-0 z-20 px-2 h-12 border-b border-r border-slate-200 dark:border-gray-700 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 text-center text-[10px] font-black">P</th>
                <th scope="col" title="Atrasos (AT)" className="sticky top-0 z-20 px-2 h-12 border-b border-r border-slate-200 dark:border-gray-700 bg-orange-50 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300 text-center text-[10px] font-black">AT</th>
                <th scope="col" title="Inasistencias (AS + AC)" className="sticky top-0 z-20 px-2 h-12 border-b border-r border-slate-200 dark:border-gray-700 bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 text-center text-[10px] font-black">AUS</th>
                <th scope="col" title="Días Libres (LIB — no es inasistencia)" className="sticky top-0 z-20 px-2 h-12 border-b border-r border-slate-200 dark:border-gray-700 bg-teal-50 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300 text-center text-[10px] font-black">LIB</th>
                <th scope="col" title="Justificados / Permisos / Acuerdos (LIC + VAC + PE + PC)" className="sticky top-0 z-20 px-2 h-12 border-b border-r border-slate-200 dark:border-gray-700 bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 text-center text-[10px] font-black">JUS</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(group => {
                const secColor = getSectionColor(group.section, sectionItems);
                return (
                <React.Fragment key={group.section}>
                  <tr>
                    <td
                      colSpan={dayMeta.length + 6}
                      className="font-black text-[11px] uppercase tracking-wide px-3 py-2 border-b border-l-4 text-slate-800 dark:text-slate-100"
                      style={{
                        borderLeftColor: secColor,
                        backgroundColor: `${secColor}18`,
                        borderBottomColor: `${secColor}33`,
                      }}
                    >
                      <span className="inline-flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: secColor }} />
                        {group.section} · {group.workers.length} trabajador{group.workers.length === 1 ? '' : 'es'}
                      </span>
                    </td>
                  </tr>
                  {group.workers.map(worker => {
                    const records = attendance[worker.id] ?? {};
                    let countP = 0; let countAT = 0; let countAus = 0; let countLib = 0; let countJust = 0;
                    return (
                      <tr key={worker.id} className="group">
                        <th scope="row" className="sticky left-0 z-10 bg-white dark:bg-gray-800 text-left px-3 py-2 border-b border-r border-slate-100 dark:border-gray-700 min-w-[205px] max-w-[205px]">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-gray-700 overflow-hidden flex items-center justify-center text-xs font-bold text-slate-500 shrink-0">
                              {worker.photo
                                ? <img src={worker.photo} alt="" className="w-full h-full object-cover" />
                                : (worker.name[0] ?? '?')}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-700 dark:text-gray-200 truncate">{worker.name}</p>
                              <p className="text-[10px] text-slate-400 font-mono truncate">
                                {worker.rut} · {SCHEDULE_LABELS[worker.scheduleCode ?? (worker.shift === 'Noche' ? 'NOCHE' : worker.shift === 'Tarde' ? 'TARDE' : 'MANANA')]}
                                {worker.rotatingShiftCode ? ` · T-${worker.rotatingShiftCode}` : ''}
                              </p>
                            </div>
                          </div>
                        </th>
                        {dayMeta.map(meta => {
                          const record = records[meta.dateKey];
                          const mark = resolveGanttMark(record);
                          const visual = resolveGanttCellVisual(record, catalogByCode);
                          const daySched = !record ? resolveWorkerDaySchedule(worker, meta.dateKey, planning) : null;
                          if (mark === 'P' || mark === 'PP') countP++;
                          else if (mark === 'AT') countAT++;
                          else if (mark === 'AS' || mark === 'AC') countAus++;
                          else if (mark === 'LIB') countLib++;
                          else if (mark === 'LIC' || mark === 'VAC' || mark === 'PE' || mark === 'PC') countJust++;

                          const matchesStatusFilter = !statusFilter || !visual || visual.typeCode === statusFilter || record?.status === statusFilter;
                          const label = `${worker.name} · ${meta.dateKey} · ${visual ? visual.label : (daySched?.isRestDay ? 'Libre programado' : 'Sin registro')}`;
                          const redactMedical = isViewer && mark === 'LIC';
                          const clickable = !!onCellClick && canEdit;
                          return (
                            <td
                              key={meta.day}
                              onClick={clickable ? () => onCellClick(worker.id, meta.dateKey) : undefined}
                              onKeyDown={
                                clickable
                                  ? e => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        onCellClick(worker.id, meta.dateKey);
                                      }
                                    }
                                  : undefined
                              }
                              role={clickable ? 'button' : undefined}
                              tabIndex={clickable ? 0 : undefined}
                              style={visual?.customColor ? { backgroundColor: visual.customColor, color: '#ffffff' } : undefined}
                              title={[
                                label,
                                !redactMedical ? record?.reason : 'Reservado',
                                !redactMedical ? record?.comment : undefined,
                                !redactMedical && record?.documentRef ? `Doc: ${record.documentRef}` : undefined,
                              ].filter(Boolean).join(' · ')}
                              aria-label={label}
                              className={`w-9 min-w-9 h-9 text-center font-black text-[10px] border-b border-r border-slate-100 dark:border-gray-700/60 ${visual?.className ?? (!visual ? meta.emptyBg : '')} ${!matchesStatusFilter ? 'opacity-20' : ''} ${clickable ? 'cursor-pointer hover:ring-2 hover:ring-inset hover:ring-indigo-500 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-500' : ''}`}
                            >
                              {visual?.shortCode ?? (daySched?.isRestDay ? <span className="text-[8px] font-semibold text-teal-600/70 dark:text-teal-300/60">lib</span> : '')}
                            </td>
                          );
                        })}
                        <td className="px-2 h-9 text-center font-bold text-emerald-700 dark:text-emerald-300 border-b border-r border-slate-100 dark:border-gray-700/60">{countP}</td>
                        <td className="px-2 h-9 text-center font-bold text-orange-600 dark:text-orange-300 border-b border-r border-slate-100 dark:border-gray-700/60">{countAT}</td>
                        <td className="px-2 h-9 text-center font-bold text-red-600 dark:text-red-300 border-b border-r border-slate-100 dark:border-gray-700/60">{countAus}</td>
                        <td className="px-2 h-9 text-center font-bold text-teal-600 dark:text-teal-300 border-b border-r border-slate-100 dark:border-gray-700/60">{countLib}</td>
                        <td className="px-2 h-9 text-center font-bold text-purple-600 dark:text-purple-300 border-b border-r border-slate-100 dark:border-gray-700/60">{countJust}</td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 dark:bg-gray-900 font-bold text-[10px]">
                <th className="sticky left-0 bottom-0 z-20 bg-slate-100 dark:bg-gray-900 text-left px-3 py-2 border-t border-r border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-300">
                  Totales diarios (Pres. / Nov.)
                </th>
                {dailyTotals.map(dt => (
                  <td
                    key={dt.dateKey}
                    title={`${dt.dateKey}: ${dt.present} presentes, ${dt.incidents} novedades/ausencias`}
                    className="sticky bottom-0 z-10 bg-slate-50 dark:bg-gray-900 text-center py-1.5 border-t border-r border-slate-200 dark:border-gray-700"
                  >
                    <div className="text-emerald-600 dark:text-emerald-400 leading-none">{dt.present}</div>
                    <div className="text-red-500 dark:text-red-400 leading-none mt-0.5">{dt.incidents}</div>
                  </td>
                ))}
                <td colSpan={5} className="sticky bottom-0 z-10 bg-slate-100 dark:bg-gray-900 text-center px-2 border-t border-slate-200 dark:border-gray-700 text-slate-500">
                  Mensual
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
};
