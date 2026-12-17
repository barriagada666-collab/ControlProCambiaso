import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Button, ConfirmationModal, Icon, Toast } from '../../components/common/UiComponents';
import { classifyAttendanceRecord, getSelectableCatalogItems } from '../../domain/attendanceCatalog';
import { useToast } from '../../hooks/useToast';
import { downloadXlsxWorkbook, triggerBlobDownload, type ExcelCellValue } from '../../services/excelExportService';
import { generateGanttPdfReport } from '../../services/pdfExportService';
import { recordExportAuditApi } from '../../services/apiClient';
import { AttendanceStatus, RotatingShiftCode, UserRole, WorkScheduleCode } from '../../types/domain';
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
  const { user, workers, attendance, catalog, sectionItems, planning, bulkMarkAttendance, bulkDeleteAttendance, authToken } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const isViewer = user?.role === UserRole.VIEWER;
  const [month, setMonth] = useState(() => new Date());
  const [sectionFilter, setSectionFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [scheduleFilter, setScheduleFilter] = useState<'' | WorkScheduleCode>('');
  const [rotShiftFilter, setRotShiftFilter] = useState<'' | 'NONE' | RotatingShiftCode>('');
  const [statusFilter, setStatusFilter] = useState('');
  const [groupBy, setGroupBy] = useState<'section' | 'department'>('section');
  const [search, setSearch] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);

  // Edición por lotes con checkboxes en Carta Gantt
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<Set<string>>(() => new Set());
  const [batchStartDate, setBatchStartDate] = useState(() => `${formatDateKey(new Date()).slice(0, 7)}-01`);
  const [batchEndDate, setBatchEndDate] = useState(() => formatDateKey(new Date()));
  const [batchTypeCode, setBatchTypeCode] = useState('P');
  const [batchComment, setBatchComment] = useState('');
  const [batchSkipNonWorking, setBatchSkipNonWorking] = useState(true);
  const [isBatchBusy, setIsBatchBusy] = useState(false);
  const [confirmBatchMode, setConfirmBatchMode] = useState<'apply' | 'delete' | null>(null);

  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const todayKey = formatDateKey(new Date());
  const monthPrefix = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

  useEffect(() => {
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    setBatchStartDate(`${monthPrefix}-01`);
    setBatchEndDate(`${monthPrefix}-${String(lastDay).padStart(2, '0')}`);
  }, [monthPrefix, year, monthIndex]);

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
        ? 'bg-sky-100 text-[#082840] dark:bg-sky-900/50 dark:text-sky-200'
        : holiday
          ? 'bg-red-50 text-red-700 dark:bg-red-900/25 dark:text-red-300'
          : weekend
            ? 'bg-slate-100/90 text-slate-600 dark:bg-gray-700/70 dark:text-slate-300'
            : 'bg-white text-slate-700 dark:bg-gray-800 dark:text-slate-200';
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
    let grandP = 0; let grandAt = 0; let grandAus = 0; let grandLib = 0; let grandJust = 0;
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
        grandP += p; grandAt += at; grandAus += aus; grandLib += lib; grandJust += just;
        lines.push([escapeCsv(worker.section), escapeCsv(worker.department ?? ''), escapeCsv(worker.shift), escapeCsv(worker.rotatingShiftCode ? `Turno ${worker.rotatingShiftCode}` : ''), escapeCsv(worker.rut), escapeCsv(worker.name), ...cells, p, at, aus, lib, just].join(','));
      }
    }
    lines.push([
      escapeCsv('Totales diarios (Pres. / Aus.)'), '', '', '', '', '',
      ...dailyTotals.map(d => escapeCsv(`${d.present}/${d.incidents}`)),
      grandP, grandAt, grandAus, grandLib, grandJust,
    ].join(','));
    const blob = new Blob([`\uFEFF${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    triggerBlobDownload(blob, `Carta_Gantt_${monthPrefix}.csv`);
    if (authToken) {
      void recordExportAuditApi(authToken, {
        format: 'CSV',
        module: 'CartaGantt',
        scope: sectionFilter || 'Todas las secciones',
        fileName: `Carta_Gantt_${monthPrefix}.csv`,
        rowCount: visibleWorkers.length,
      });
    }
    showToast('Calendario Gantt exportado a CSV correctamente.', 'success');
  };

  const handleExportGanttXlsx = () => {
    const headers = ['Sección', 'Departamento', 'Jornada', 'Turno', 'RUT', 'Trabajador', ...dayMeta.map(m => `${m.day} ${m.weekdayShort}`), 'Presentes', 'Atrasos', 'Ausencias', 'Libres', 'Justificados'];
    const rows: ExcelCellValue[][] = [];
    const sectionSummary = new Map<string, { workers: number; p: number; at: number; aus: number; lib: number; just: number }>();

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
        const secStat = sectionSummary.get(worker.section) ?? { workers: 0, p: 0, at: 0, aus: 0, lib: 0, just: 0 };
        secStat.workers++; secStat.p += p; secStat.at += at; secStat.aus += aus; secStat.lib += lib; secStat.just += just;
        sectionSummary.set(worker.section, secStat);
        rows.push([worker.section, worker.department ?? '', worker.shift, worker.rotatingShiftCode ? `Turno ${worker.rotatingShiftCode}` : '', worker.rut, worker.name, ...cells, p, at, aus, lib, just]);
      }
    }

    // Fórmulas dinámicas Excel para totales mensuales por columna resumen
    const colToA1 = (idx: number): string => {
      let n = idx + 1;
      let s = '';
      while (n > 0) {
        const r = (n - 1) % 26;
        s = String.fromCharCode(65 + r) + s;
        n = Math.floor((n - 1) / 26);
      }
      return s;
    };
    const dataEndRow = rows.length + 1;
    const sumStartCol = 6 + dayMeta.length;
    rows.push([
      'Totales diarios (Pres. / Aus.)', '', '', '', '', '',
      ...dailyTotals.map(d => `${d.present}/${d.incidents}`),
      ...(rows.length > 0
        ? [0, 1, 2, 3, 4].map(offset => {
            const c = colToA1(sumStartCol + offset);
            return { formula: `SUM(${c}2:${c}${dataEndRow})`, numFmt: 'int' as const };
          })
        : [0, 0, 0, 0, 0]),
    ]);

    const sortedSections = [...sectionSummary.entries()].sort((a, b) => b[1].aus - a[1].aus || a[0].localeCompare(b[0], 'es'));
    const summaryRows: ExcelCellValue[][] = sortedSections.map(([sec, s], idx) => {
      const rNum = idx + 2;
      return [
        sec, s.workers, s.p, s.at, s.aus, s.lib, s.just,
        { formula: `IF((C${rNum}+D${rNum}+E${rNum})>0,(C${rNum}+D${rNum})/(C${rNum}+D${rNum}+E${rNum}),1)`, numFmt: 'pct' },
      ];
    });
    if (sortedSections.length > 0) {
      const sumEnd = sortedSections.length + 1;
      summaryRows.push([
        'Totales Generales',
        { formula: `SUM(B2:B${sumEnd})`, numFmt: 'int' },
        { formula: `SUM(C2:C${sumEnd})`, numFmt: 'int' },
        { formula: `SUM(D2:D${sumEnd})`, numFmt: 'int' },
        { formula: `SUM(E2:E${sumEnd})`, numFmt: 'int' },
        { formula: `SUM(F2:F${sumEnd})`, numFmt: 'int' },
        { formula: `SUM(G2:G${sumEnd})`, numFmt: 'int' },
        { formula: `IF((C${sumEnd + 1}+D${sumEnd + 1}+E${sumEnd + 1})>0,(C${sumEnd + 1}+D${sumEnd + 1})/(C${sumEnd + 1}+D${sumEnd + 1}+E${sumEnd + 1}),1)`, numFmt: 'pct' },
      ]);
    }

    downloadXlsxWorkbook(`Carta_Gantt_${monthPrefix}.xlsx`, [
      { name: `Gantt ${monthPrefix}`, headers, rows, freezeTopRow: true, freezeCols: 6, colorAttendanceCells: true },
      { name: 'Resumen por Sección', headers: ['Sección', 'Trabajadores', 'Presentes (P+PP)', 'Atrasos (AT)', 'Ausencias (AS+AC)', 'Libres (LIB)', 'Justificados', '% Asistencia'], rows: summaryRows, freezeTopRow: true },
    ]);
    if (authToken) {
      void recordExportAuditApi(authToken, {
        format: 'XLSX',
        module: 'CartaGantt',
        scope: sectionFilter || 'Todas las secciones',
        fileName: `Carta_Gantt_${monthPrefix}.xlsx`,
        rowCount: visibleWorkers.length,
      });
    }
    showToast('Calendario Gantt Excel (.xlsx) exportado correctamente.', 'success');
  };

  const handleExportGanttPdf = async () => {
    setExportingPdf(true);
    try {
      const pdfRows = groups.flatMap(g =>
        g.workers.map(worker => {
          const records = attendance[worker.id] ?? {};
          let p = 0; let at = 0; let aus = 0; let lib = 0; let just = 0;
          const dayCodes = dayMeta.map(m => {
            const mark = resolveGanttMark(records[m.dateKey]);
            const vis = resolveGanttCellVisual(records[m.dateKey], catalogByCode);
            if (mark === 'P' || mark === 'PP') p++;
            else if (mark === 'AT') at++;
            else if (mark === 'AS' || mark === 'AC') aus++;
            else if (mark === 'LIB') lib++;
            else if (mark === 'LIC' || mark === 'VAC' || mark === 'PE' || mark === 'PC') just++;
            return vis ? (vis.shortCode === '✓' ? 'P' : vis.shortCode) : '';
          });
          return {
            workerName: worker.name,
            rut: worker.rut,
            section: worker.section,
            dayCodes,
            presentCount: p,
            lateCount: at,
            absentCount: aus,
            libCount: lib,
            justifiedCount: just,
          };
        })
      );
      const activeFilters = [
        sectionFilter ? `Sección: ${sectionFilter}` : '',
        departmentFilter ? `Depto: ${departmentFilter}` : '',
        scheduleFilter ? `Jornada: ${SCHEDULE_LABELS[scheduleFilter]}` : '',
        rotShiftFilter ? `Turno: ${rotShiftFilter === 'NONE' ? 'Sin turno' : rotShiftFilter}` : '',
        statusFilter ? `Novedad: ${statusFilter}` : '',
        search.trim() ? `Búsqueda: "${search.trim()}"` : '',
      ].filter(Boolean).join(' · ');

      await generateGanttPdfReport({
        monthLabel: `${MONTHS_ES[monthIndex]} ${year}`,
        monthPrefix,
        user: user?.name ?? 'Administrador',
        filterSummary: activeFilters || 'Todas las secciones y turnos',
        dayHeaders: dayMeta.map(m => `${m.day}\n${m.holidayInfo ? 'FER' : m.weekdayShort}`),
        rows: pdfRows,
        dailyTotals: dailyTotals.map(d => ({ present: d.present, incidents: d.incidents })),
      });
      if (authToken) {
        void recordExportAuditApi(authToken, {
          format: 'PDF',
          module: 'CartaGantt',
          scope: sectionFilter || 'Todas las secciones',
          fileName: `Carta_Gantt_${monthPrefix}.pdf`,
          rowCount: pdfRows.length,
        });
      }
      showToast('Calendario Gantt PDF generado correctamente.', 'success');
    } catch {
      showToast('No se pudo generar el PDF de Carta Gantt.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const toggleWorkerSelected = (workerId: string) => {
    setSelectedWorkerIds(prev => {
      const next = new Set(prev);
      if (next.has(workerId)) next.delete(workerId);
      else next.add(workerId);
      return next;
    });
  };

  const allVisibleSelected = visibleWorkers.length > 0 && visibleWorkers.every(w => selectedWorkerIds.has(w.id));
  const selectedWorkersList = useMemo(
    () => workers.filter(w => selectedWorkerIds.has(w.id)),
    [workers, selectedWorkerIds]
  );

  const enumerateRangeDates = (start: string, end: string): string[] => {
    if (!start || !end || start > end) return [];
    const dates: string[] = [];
    const cur = new Date(`${start}T12:00:00`);
    const limit = new Date(`${end}T12:00:00`);
    let guard = 0;
    while (cur <= limit && guard < 62) {
      dates.push(formatDateKey(cur));
      cur.setDate(cur.getDate() + 1);
      guard++;
    }
    return dates;
  };

  const batchPreview = useMemo(() => {
    if (!confirmBatchMode || selectedWorkersList.length === 0) return null;
    const rangeDates = enumerateRangeDates(batchStartDate, batchEndDate);
    let targetCells = 0;
    let overwriteCount = 0;
    let offDayCount = 0;
    const samples: string[] = [];

    for (const w of selectedWorkersList) {
      for (const dk of rangeDates) {
        const dObj = new Date(`${dk}T12:00:00`);
        const isOff = isWeekend(dObj) || Boolean(getOfficialHolidayInfo(dk, planning.holidays));
        if (confirmBatchMode === 'apply' && batchSkipNonWorking && isOff) continue;
        const existing = attendance[w.id]?.[dk];
        if (confirmBatchMode === 'delete') {
          if (existing) {
            targetCells++;
            if (samples.length < 4) samples.push(`${w.name} (${dk}: ${existing.typeCode ?? existing.status})`);
          }
        } else {
          targetCells++;
          if (isOff) offDayCount++;
          if (existing) {
            overwriteCount++;
            if (samples.length < 4) samples.push(`${w.name} (${dk}: ${existing.typeCode ?? existing.status} → ${batchTypeCode})`);
          }
        }
      }
    }
    return { rangeDatesCount: rangeDates.length, targetCells, overwriteCount, offDayCount, samples };
  }, [confirmBatchMode, selectedWorkersList, batchStartDate, batchEndDate, batchSkipNonWorking, attendance, planning.holidays, batchTypeCode]);

  const executeBatchGantt = async () => {
    if (!confirmBatchMode || selectedWorkersList.length === 0) return;
    const rangeDates = enumerateRangeDates(batchStartDate, batchEndDate);
    if (rangeDates.length === 0) {
      showToast('Selecciona un rango de fechas válido (máximo 62 días).', 'error');
      setConfirmBatchMode(null);
      return;
    }

    setIsBatchBusy(true);
    try {
      if (confirmBatchMode === 'delete') {
        const toDelete: { workerId: string; dateKey: string }[] = [];
        for (const w of selectedWorkersList) {
          for (const dk of rangeDates) {
            if (attendance[w.id]?.[dk]) {
              toDelete.push({ workerId: w.id, dateKey: dk });
            }
          }
        }
        if (toDelete.length === 0) {
          showToast('No había marcas registradas en el rango seleccionado.', 'error');
          return;
        }
        const removed = await bulkDeleteAttendance(toDelete);
        showToast(removed > 0 ? `${removed} registro(s) eliminado(s) en lote.` : 'No se pudieron eliminar registros.', removed > 0 ? 'success' : 'error');
        if (removed > 0) setSelectedWorkerIds(new Set());
      } else {
        const cat = catalogByCode.get(batchTypeCode) ?? selectableCatalog[0];
        const status: AttendanceStatus = cat?.baseStatus ?? AttendanceStatus.PRESENT;
        const items = [];
        for (const w of selectedWorkersList) {
          for (const dk of rangeDates) {
            const dObj = new Date(`${dk}T12:00:00`);
            const isHol = Boolean(getOfficialHolidayInfo(dk, planning.holidays));
            if (batchSkipNonWorking && (isWeekend(dObj) || isHol)) continue;
            items.push({
              workerId: w.id,
              dateKey: dk,
              status,
              typeCode: cat?.code ?? batchTypeCode,
              section: w.section,
              reason: cat?.name,
              comment: batchComment.trim() || undefined,
            });
          }
        }
        if (items.length === 0) {
          showToast('Sin días aplicables en el rango (revisa fines de semana/feriados).', 'error');
          return;
        }
        const saved = await bulkMarkAttendance(items, 'GANTT_BATCH');
        showToast(saved > 0 ? `${saved} marca(s) aplicada(s) en Carta Gantt.` : 'No se pudieron guardar los cambios.', saved > 0 ? 'success' : 'error');
        if (saved > 0) {
          setSelectedWorkerIds(new Set());
          setBatchComment('');
        }
      }
    } finally {
      setIsBatchBusy(false);
      setConfirmBatchMode(null);
    }
  };

  const extraActiveCatalog = useMemo(
    () => selectableCatalog.filter(c => !(GANTT_MARK_ORDER as readonly string[]).includes(c.code)),
    [selectableCatalog]
  );

  return (
    <div className="flex flex-col gap-3 min-h-0 flex-1">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 pointer-events-none">
          <div className="pointer-events-auto">
            <Toast message={toast.message} type={toast.type} onClose={hideToast} />
          </div>
        </div>
      )}
      <ConfirmationModal
        isOpen={confirmBatchMode !== null}
        title={confirmBatchMode === 'delete' ? 'Eliminar marcas seleccionadas' : 'Confirmar edición masiva en Carta Gantt'}
        isLoading={isBatchBusy}
        message={
          confirmBatchMode === 'delete'
            ? `Trabajadores: ${selectedWorkersList.length} (${selectedWorkersList.slice(0, 3).map(w => w.name).join(', ')}${selectedWorkersList.length > 3 ? '…' : ''}). Rango: ${batchStartDate} al ${batchEndDate}. Se eliminarán ${batchPreview?.targetCells ?? 0} registro(s) con trazabilidad en historial.${batchPreview?.samples.length ? ` Ejemplos: ${batchPreview.samples.join(' | ')}` : ''}`
            : `Trabajadores: ${selectedWorkersList.length} · Rango: ${batchStartDate} al ${batchEndDate}. Total celdas a escribir: ${batchPreview?.targetCells ?? 0} con código "${batchTypeCode}". Sobrescrituras sobre valores existentes: ${batchPreview?.overwriteCount ?? 0}.${(batchPreview?.offDayCount ?? 0) > 0 ? ` Atención: ${batchPreview?.offDayCount} celda(s) caen en fin de semana o feriado.` : ''}${batchPreview?.samples.length ? ` Ejemplos: ${batchPreview.samples.join(' | ')}` : ''}`
        }
        confirmText={confirmBatchMode === 'delete' ? `Eliminar (${batchPreview?.targetCells ?? 0})` : `Aplicar (${batchPreview?.targetCells ?? 0} marcas)`}
        type={confirmBatchMode === 'delete' ? 'danger' : (batchPreview?.overwriteCount ? 'warning' : 'info')}
        onCancel={() => { if (!isBatchBusy) setConfirmBatchMode(null); }}
        onConfirm={() => { void executeBatchGantt(); }}
      />

      {/* Barra de controles */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl shrink-0">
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
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{totalWorkers} trab.</span>
          {canEdit && totalWorkers > 0 && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                setSelectedWorkerIds(
                  allVisibleSelected ? new Set() : new Set(visibleWorkers.map(w => w.id))
                )
              }
            >
              {allVisibleSelected ? 'Deseleccionar todos' : 'Sel. visibles'}
            </Button>
          )}
          {totalWorkers > 0 && (
            <>
              <Button size="sm" variant="secondary" onClick={handleExportGanttCsv} icon="download">CSV</Button>
              <Button size="sm" variant="soft" onClick={handleExportGanttXlsx} icon="download">XLSX</Button>
              <Button size="sm" onClick={() => { void handleExportGanttPdf(); }} isLoading={exportingPdf} icon="download">PDF</Button>
            </>
          )}
        </div>
      </div>

      {/* Barra CRUD por lotes mediante checkboxes */}
      {canEdit && selectedWorkerIds.size > 0 && (
        <div className="surface-card px-3.5 py-2.5 rounded-2xl border-sky-300/80 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-900/20 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2 text-xs font-bold text-[#082840] dark:text-sky-200">
            <span>{selectedWorkerIds.size} trabajador(es) seleccionado(s)</span>
            <button
              type="button"
              onClick={() => setSelectedWorkerIds(new Set())}
              className="text-[11px] underline text-slate-600 dark:text-slate-300 hover:text-red-600"
            >
              Limpiar
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Desde
              <input
                type="date"
                value={batchStartDate}
                onChange={e => setBatchStartDate(e.target.value)}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-800 dark:text-white text-xs"
              />
            </label>
            <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              Hasta
              <input
                type="date"
                value={batchEndDate}
                onChange={e => setBatchEndDate(e.target.value)}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-800 dark:text-white text-xs"
              />
            </label>
            <select
              aria-label="Código novedad en lote"
              value={batchTypeCode}
              onChange={e => setBatchTypeCode(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-800 dark:text-white text-xs font-bold"
            >
              {selectableCatalog.map(c => (
                <option key={c.code} value={c.code}>{c.shortCode} — {c.name}</option>
              ))}
            </select>
            <input
              type="text"
              value={batchComment}
              onChange={e => setBatchComment(e.target.value)}
              placeholder="Obs. / motivo opcional..."
              className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-800 dark:text-white text-xs w-40"
            />
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={batchSkipNonWorking}
                onChange={e => setBatchSkipNonWorking(e.target.checked)}
                className="accent-[#0c4a6e]"
              />
              Omitir sáb/dom/feriados
            </label>
            <Button
              size="sm"
              onClick={() => setConfirmBatchMode('apply')}
              disabled={isBatchBusy}
              icon="check"
            >
              Aplicar lote
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setConfirmBatchMode('delete')}
              disabled={isBatchBusy}
            >
              Borrar marcas
            </Button>
          </div>
        </div>
      )}

      {/* Leyenda dinámica */}
      <div className="surface-card flex flex-wrap gap-x-4 gap-y-1.5 items-center px-3 py-2 rounded-2xl shrink-0">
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
      <div className="flex-1 min-h-0 overflow-auto rounded-2xl border border-slate-200/90 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-xs">
        {groups.length === 0 ? (
          <div className="p-10 text-center text-slate-500 dark:text-slate-300 text-sm">No hay trabajadores activos para mostrar con los filtros aplicados.</div>
        ) : (
          <table className="border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-30 bg-white dark:bg-gray-800 text-left px-3 py-2 border-b border-r border-slate-200/80 dark:border-gray-700 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)] min-w-[225px] max-w-[225px]">
                  <div className="flex items-center gap-2">
                    {canEdit && (
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={e =>
                          setSelectedWorkerIds(
                            e.target.checked ? new Set(visibleWorkers.map(w => w.id)) : new Set()
                          )
                        }
                        aria-label="Seleccionar todos los trabajadores visibles en Gantt"
                        className="w-3.5 h-3.5 accent-[#0c4a6e] rounded"
                      />
                    )}
                    <span className="text-[10px] font-black uppercase tracking-wide text-slate-700 dark:text-slate-200">Trabajador</span>
                  </div>
                </th>
                {dayMeta.map(meta => (
                  <th
                    key={meta.day}
                    scope="col"
                    title={meta.holidayInfo ? `${meta.dateKey} · ${meta.holidayInfo.name}${meta.holidayInfo.irrenunciable ? ' (Irrenunciable Ley 19.973)' : ''}` : meta.dateKey}
                    className={`sticky top-0 z-20 w-9 min-w-9 h-12 border-b border-r border-slate-200/70 dark:border-gray-700/70 text-center ${meta.headerBg}`}
                  >
                    <div className="text-[11px] font-black leading-none">{meta.day}</div>
                    <div className="text-[9px] uppercase mt-0.5">{meta.holidayInfo ? 'FER' : meta.weekdayShort}</div>
                  </th>
                ))}
                <th scope="col" title="Presentes (P + PP)" className="sticky top-0 z-20 min-w-[44px] px-2 h-12 border-b border-r border-slate-200/70 dark:border-gray-700/70 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 text-center text-[10px] font-black">P</th>
                <th scope="col" title="Atrasos (AT)" className="sticky top-0 z-20 min-w-[44px] px-2 h-12 border-b border-r border-slate-200/70 dark:border-gray-700/70 bg-orange-50 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200 text-center text-[10px] font-black">AT</th>
                <th scope="col" title="Inasistencias (AS + AC)" className="sticky top-0 z-20 min-w-[44px] px-2 h-12 border-b border-r border-slate-200/70 dark:border-gray-700/70 bg-red-50 text-red-800 dark:bg-red-900/40 dark:text-red-200 text-center text-[10px] font-black">AUS</th>
                <th scope="col" title="Días Libres (LIB — no es inasistencia)" className="sticky top-0 z-20 min-w-[44px] px-2 h-12 border-b border-r border-slate-200/70 dark:border-gray-700/70 bg-teal-50 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200 text-center text-[10px] font-black">LIB</th>
                <th scope="col" title="Justificados / Permisos / Acuerdos (LIC + VAC + PE + PC)" className="sticky top-0 z-20 min-w-[44px] px-2 h-12 border-b border-r border-slate-200/70 dark:border-gray-700/70 bg-purple-50 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200 text-center text-[10px] font-black">JUS</th>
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
                        <th scope="row" className={`sticky left-0 z-10 text-left px-3 py-2 border-b border-r border-slate-200/70 dark:border-gray-700/70 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)] min-w-[225px] max-w-[225px] ${selectedWorkerIds.has(worker.id) ? 'bg-sky-50 dark:bg-sky-900/30' : 'bg-white dark:bg-gray-800'}`}>
                          <div className="flex items-center gap-2">
                            {canEdit && (
                              <input
                                type="checkbox"
                                checked={selectedWorkerIds.has(worker.id)}
                                onChange={() => toggleWorkerSelected(worker.id)}
                                aria-label={`Seleccionar a ${worker.name}`}
                                className="w-3.5 h-3.5 accent-[#0c4a6e] rounded shrink-0"
                              />
                            )}
                            <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-gray-700 overflow-hidden flex items-center justify-center text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
                              {worker.photo
                                ? <img src={worker.photo} alt="" className="w-full h-full object-cover" />
                                : (worker.name[0] ?? '?')}
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-slate-800 dark:text-gray-100 truncate">{worker.name}</p>
                              <p className="text-[10px] text-slate-600 dark:text-slate-300 font-mono truncate">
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
                              className={`w-9 min-w-9 h-9 text-center font-black text-[10px] border-b border-r border-slate-200/50 dark:border-gray-700/50 ${visual?.className ?? (!visual ? meta.emptyBg : '')} ${!matchesStatusFilter ? 'opacity-20' : ''} ${clickable ? 'cursor-pointer hover:ring-2 hover:ring-inset hover:ring-[#0c4a6e] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#0c4a6e]' : ''}`}
                            >
                              {visual?.shortCode ?? (daySched?.isRestDay ? <span className="text-[8px] font-semibold text-teal-600/70 dark:text-teal-300/60">lib</span> : '')}
                            </td>
                          );
                        })}
                        <td className="min-w-[44px] px-2 h-9 text-center font-bold text-emerald-700 dark:text-emerald-300 border-b border-r border-slate-200/50 dark:border-gray-700/50">{countP}</td>
                        <td className="min-w-[44px] px-2 h-9 text-center font-bold text-orange-600 dark:text-orange-300 border-b border-r border-slate-200/50 dark:border-gray-700/50">{countAT}</td>
                        <td className="min-w-[44px] px-2 h-9 text-center font-bold text-red-600 dark:text-red-300 border-b border-r border-slate-200/50 dark:border-gray-700/50">{countAus}</td>
                        <td className="min-w-[44px] px-2 h-9 text-center font-bold text-teal-600 dark:text-teal-300 border-b border-r border-slate-200/50 dark:border-gray-700/50">{countLib}</td>
                        <td className="min-w-[44px] px-2 h-9 text-center font-bold text-purple-600 dark:text-purple-300 border-b border-r border-slate-200/50 dark:border-gray-700/50">{countJust}</td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 dark:bg-gray-900 font-bold text-[10px]">
                <th className="sticky left-0 bottom-0 z-20 bg-slate-100 dark:bg-gray-900 text-left px-3 py-2 border-t border-r border-slate-200 dark:border-gray-700 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)] text-slate-700 dark:text-slate-200">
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
