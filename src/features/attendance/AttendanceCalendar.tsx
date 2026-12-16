import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Icon, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG, STATUS_CONFIG } from '../../config/appConfig';
import { addDays, formatDateKey, isHoliday, isWeekend, parseDateKey } from '../../utils/dateUtils';
import { countConsecutiveAbsences } from '../../utils/statsUtils';
import { AttendanceStatus, UserRole, type AttendanceHistoryEntry } from '../../types/domain';
import { useToast } from '../../hooks/useToast';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';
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

const expandDateRange = (startKey: string, endKey: string, skipOffDays: boolean): string[] => {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end || startKey > endKey) return [];
  const keys: string[] = [];
  let cursor = start;
  // Límite de seguridad de 366 días por operación en lote.
  for (let i = 0; i <= 366; i++) {
    const key = formatDateKey(cursor);
    if (!skipOffDays || (!isWeekend(cursor) && !isHoliday(key))) {
      keys.push(key);
    }
    if (key === endKey) break;
    cursor = addDays(cursor, 1);
  }
  return keys;
};

const QUICK_PILLS: { status: AttendanceStatus; code: string; label: string }[] = [
  { status: AttendanceStatus.PRESENT, code: 'P', label: 'Presente' },
  { status: AttendanceStatus.LATE, code: 'AT', label: 'Atraso' },
  { status: AttendanceStatus.ABSENT, code: 'AS', label: 'Ausente' },
  { status: AttendanceStatus.LICENSE, code: 'L', label: 'Licencia' },
  { status: AttendanceStatus.VACATION, code: 'V', label: 'Vacaciones' },
  { status: AttendanceStatus.PERMIT, code: 'PE', label: 'Permiso' },
];

export const AttendanceCalendar = () => {
  const { workers, attendance, sections, sectionItems, catalog, reasonsCatalog, markAttendance, bulkMarkAttendance, bulkDeleteAttendance, loadAttendanceHistory, user } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [workerSearch, setWorkerSearch] = useState('');
  const [month, setMonth] = useState(() => new Date());
  const [view, setView] = useState<'gantt' | 'calendar' | 'rollcall'>('gantt');

  // Estado del Pase de Lista Diario
  const [rollCallDate, setRollCallDate] = useState(() => formatDateKey(new Date()));
  const [rollCallSection, setRollCallSection] = useState('');
  const [rollCallShift, setRollCallShift] = useState<'ALL' | 'Mañana' | 'Tarde'>('ALL');
  const [rollCallSearch, setRollCallSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchStatus, setBatchStatus] = useState<AttendanceStatus>(AttendanceStatus.PRESENT);
  const [batchComment, setBatchComment] = useState('');
  const [isRollCallSaving, setIsRollCallSaving] = useState(false);

  // Estado del Modal de Asistencia (individual + rango + catálogo + historial)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'form' | 'history'>('form');
  const [isSaving, setIsSaving] = useState(false);
  const [modalWorkerId, setModalWorkerId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [useRange, setUseRange] = useState(false);
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [skipOffDays, setSkipOffDays] = useState(true);
  const [draftStatus, setDraftStatus] = useState<AttendanceStatus | null>(null);
  const [modalTypeCode, setModalTypeCode] = useState<string>('PRESENT');
  const [modalSection, setModalSection] = useState<string>('');
  const [modalReason, setModalReason] = useState<string>('');
  const [modalDocumentRef, setModalDocumentRef] = useState<string>('');
  const [cellHistory, setCellHistory] = useState<AttendanceHistoryEntry[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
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

  const modalWorker = useMemo(
    () => activeWorkers.find(w => w.id === (modalWorkerId ?? selectedWorker?.id)),
    [activeWorkers, modalWorkerId, selectedWorker?.id]
  );

  // Filtrado y métricas de Pase de Lista Diario
  const rollCallWorkers = useMemo(() => {
    const term = normalizeSearch(rollCallSearch);
    return activeWorkers.filter(w => {
      if (rollCallSection && w.section !== rollCallSection) return false;
      if (rollCallShift !== 'ALL' && w.shift !== rollCallShift) return false;
      if (!term) return true;
      return (
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        w.rut.toLowerCase().includes(term)
      );
    });
  }, [activeWorkers, rollCallSection, rollCallShift, rollCallSearch]);

  const rollCallSummary = useMemo(() => {
    let present = 0; let late = 0; let absent = 0; let justified = 0; let unmarked = 0;
    for (const w of rollCallWorkers) {
      const rec = attendance[w.id]?.[rollCallDate];
      if (!rec) { unmarked++; continue; }
      const cat = STATUS_CONFIG[rec.status]?.category;
      if (cat === 'PRESENT') present++;
      else if (cat === 'LATE') late++;
      else if (cat === 'ABSENT') absent++;
      else if (cat === 'JUSTIFIED') justified++;
    }
    return { total: rollCallWorkers.length, present, late, absent, justified, unmarked };
  }, [rollCallWorkers, attendance, rollCallDate]);

  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const days = useMemo(() => Array.from({ length: daysInMonth }, (_, i) => i + 1), [daysInMonth]);
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const validationWarning = useMemo(() => {
    if (!modalWorker || !selectedDate || !draftStatus) return null;
    const date = parseDateKey(selectedDate);
    if (!date) return null;

    const isDayHoliday = isHoliday(selectedDate);
    const isDayWeekend = isWeekend(date);
    if ((isDayHoliday || isDayWeekend) && draftStatus === AttendanceStatus.PRESENT && !useRange) {
      return `📅 Advertencia: día ${isDayHoliday ? 'feriado' : 'de fin de semana'}.`;
    }

    const config = STATUS_CONFIG[draftStatus];
    if (config.category === 'ABSENT') {
      const count = countConsecutiveAbsences(attendance[modalWorker.id], selectedDate, {
        assumeTargetAbsent: true,
        includeForward: true,
      });
      if (count >= APP_CONFIG.businessRules.maxConsecutiveAbsences) {
        return `⚠️ Alerta: alcanzará ${count} ausencias consecutivas.`;
      }
    }
    return null;
  }, [modalWorker, selectedDate, draftStatus, attendance, useRange]);

  const activeCatalog = useMemo(
    () => catalog.filter(c => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [catalog]
  );
  const selectedCatalogItem = useMemo(
    () => catalog.find(c => c.code === modalTypeCode) ?? activeCatalog.find(c => c.baseStatus === draftStatus),
    [catalog, activeCatalog, modalTypeCode, draftStatus]
  );

  const openModal = (dateKey: string, targetWorkerId?: string) => {
    const workerId = targetWorkerId ?? selectedWorker?.id;
    const targetWorker = activeWorkers.find(w => w.id === workerId);
    if (!canEdit || !targetWorker) return;
    const record = attendance[targetWorker.id]?.[dateKey];
    const resolvedType = record?.typeCode
      ?? (record?.status === AttendanceStatus.ABSENT && record?.comment?.trim() ? 'ABSENT_JUSTIFIED' : record?.status)
      ?? 'PRESENT';

    setModalWorkerId(targetWorker.id);
    setSelectedDate(dateKey);
    setRangeEndDate(dateKey);
    setUseRange(false);
    setSkipOffDays(true);
    setModalTab('form');
    setDraftStatus(record?.status ?? null);
    setModalTypeCode(resolvedType);
    setModalSection(record?.section || targetWorker.section);
    setModalReason(record?.reason ?? '');
    setModalDocumentRef(record?.documentRef ?? '');
    setComment(record?.comment ?? '');
    setValidationError(null);
    setIsModalOpen(true);

    setIsLoadingHistory(true);
    void loadAttendanceHistory({ workerId: targetWorker.id, dateKey, limit: 25 })
      .then(entries => setCellHistory(entries))
      .finally(() => setIsLoadingHistory(false));
  };

  const executeSave = async (status: AttendanceStatus | null, text: string) => {
    if (!modalWorker || !selectedDate || isSaving) return;
    setIsSaving(true);
    try {
      const extras = {
        typeCode: modalTypeCode,
        section: modalSection || modalWorker.section,
        reason: modalReason.trim() || undefined,
        documentRef: modalDocumentRef.trim() || undefined,
        source: 'MANUAL',
      };
      if (useRange && status !== null) {
        const rangeKeys = expandDateRange(selectedDate, rangeEndDate, skipOffDays);
        if (rangeKeys.length === 0) {
          setValidationError('El rango de fechas es inválido o no contiene días aplicables.');
          return;
        }
        const applied = await bulkMarkAttendance(
          rangeKeys.map(dateKey => ({
            workerId: modalWorker.id,
            dateKey,
            status,
            typeCode: extras.typeCode,
            section: extras.section,
            reason: extras.reason,
            comment: text,
            documentRef: extras.documentRef,
          }))
        );
        if (applied === 0) {
          setValidationError('No se pudo guardar el rango. Revisa los datos o la conexión.');
          return;
        }
        showToast(`Se aplicó el estado a ${applied} día(s)`, 'success');
      } else {
        const ok = await markAttendance(modalWorker.id, selectedDate, status, text, extras);
        if (!ok) {
          setValidationError('No se pudo guardar el registro. Revisa los datos o la conexión.');
          return;
        }
        showToast(status === null ? 'Registro eliminado' : 'Asistencia guardada', 'success');
      }
      setIsModalOpen(false);
      setPendingConfirmation(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAttempt = () => {
    if (!modalWorker || !selectedDate) return;
    const current = attendance[modalWorker.id]?.[selectedDate];

    if (draftStatus === null) {
      if (!current) {
        setValidationError('Selecciona un tipo de novedad para guardar.');
        return;
      }
      setPendingConfirmation({
        isOpen: true,
        title: 'Eliminar registro',
        message: `¿Borrar el registro del ${selectedDate} para ${modalWorker.name}?`,
        type: 'danger',
        action: () => executeSave(null, ''),
      });
      return;
    }

    if (useRange && (!rangeEndDate || rangeEndDate < selectedDate)) {
      setValidationError('La fecha de término debe ser igual o posterior a la fecha de inicio.');
      return;
    }

    if (selectedCatalogItem?.requiresReason && modalReason.trim().length < 3 && comment.trim().length < 5) {
      setValidationError(`El tipo "${selectedCatalogItem.name}" requiere indicar un motivo (mín. 3 caracteres) u observación.`);
      return;
    }

    if (selectedCatalogItem?.requiresDocument && !modalDocumentRef.trim() && comment.trim().length < 5) {
      setValidationError(`El tipo "${selectedCatalogItem.name}" requiere referencia de documento justificativo (ej. folio licencia/certificado).`);
      return;
    }

    const typeLabel = selectedCatalogItem?.name ?? STATUS_CONFIG[draftStatus].label;
    setPendingConfirmation({
      isOpen: true,
      title: current ? 'Confirmar modificación de registro' : 'Confirmar registro diario',
      message: current
        ? `¿Confirmas actualizar el ${selectedDate} de ${modalWorker.name} (sección ${modalSection}) a "${typeLabel}"?`
        : `¿Confirmas registrar "${typeLabel}" el ${selectedDate} para ${modalWorker.name} (sección ${modalSection})?`,
      type: current ? 'warning' : 'info',
      action: () => executeSave(draftStatus, comment),
    });
  };

  const handleQuickMark = async (workerId: string, status: AttendanceStatus) => {
    if (!canEdit || isRollCallSaving) return;
    if (STATUS_CONFIG[status].category === 'JUSTIFIED') {
      // Abrir modal para ingresar motivo obligatorio (>= 5 chars)
      setSelectedWorkerId(workerId);
      setModalWorkerId(workerId);
      setSelectedDate(rollCallDate);
      setRangeEndDate(rollCallDate);
      setUseRange(false);
      setDraftStatus(status);
      setComment(attendance[workerId]?.[rollCallDate]?.comment ?? '');
      setValidationError(null);
      setIsModalOpen(true);
      return;
    }
    setIsRollCallSaving(true);
    try {
      const ok = await markAttendance(workerId, rollCallDate, status);
      if (ok) showToast(`${STATUS_CONFIG[status].label} guardado`, 'success');
    } finally {
      setIsRollCallSaving(false);
    }
  };

  const handleBatchRollCall = async (clear = false) => {
    if (!canEdit || selectedIds.size === 0 || isRollCallSaving) return;
    if (!clear && STATUS_CONFIG[batchStatus].category === 'JUSTIFIED' && batchComment.trim().length < 5) {
      showToast('Para Licencias, Vacaciones o Permisos ingresa un comentario de al menos 5 caracteres.', 'error');
      return;
    }
    setIsRollCallSaving(true);
    try {
      if (clear) {
        const items = [...selectedIds]
          .filter(id => !!attendance[id]?.[rollCallDate])
          .map(workerId => ({ workerId, dateKey: rollCallDate }));
        if (items.length === 0) {
          showToast('Ninguno de los seleccionados tiene marca en esa fecha.', 'error');
          return;
        }
        const removed = await bulkDeleteAttendance(items);
        if (removed > 0) showToast(`Se limpiaron ${removed} registro(s)`, 'success');
      } else {
        const applied = await bulkMarkAttendance(
          [...selectedIds].map(workerId => ({
            workerId,
            dateKey: rollCallDate,
            status: batchStatus,
            comment: batchComment.trim() || undefined,
          }))
        );
        if (applied > 0) {
          showToast(`Se aplicó "${STATUS_CONFIG[batchStatus].label}" a ${applied} trabajador(es)`, 'success');
          setSelectedIds(new Set());
        }
      }
    } finally {
      setIsRollCallSaving(false);
    }
  };

  const toggleSelectWorker = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const changeMonth = (delta: number) =>
    setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));

  const changeYear = (delta: number) =>
    setMonth(prev => {
      const nextYear = prev.getFullYear() + delta;
      if (nextYear < 1900 || nextYear > 2050) return prev;
      return new Date(nextYear, prev.getMonth(), 1);
    });

  const currentRecord = modalWorker && selectedDate ? attendance[modalWorker.id]?.[selectedDate] : undefined;

  return (
    <div className="flex flex-col gap-4 h-[calc(100vh-140px)] relative animate-fadeIn">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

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

      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex p-1 bg-slate-100 dark:bg-gray-900/50 rounded-xl">
          <button
            onClick={() => setView('gantt')}
            className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${view === 'gantt' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Carta Gantt
          </button>
          <button
            onClick={() => setView('calendar')}
            className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${view === 'calendar' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Registro diario
          </button>
          <button
            onClick={() => setView('rollcall')}
            className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${view === 'rollcall' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Pase de lista (Lote)
          </button>
        </div>
      </div>

      {view === 'gantt' ? (
        <AttendanceGantt canEdit={canEdit} onCellClick={(workerId, dateKey) => openModal(dateKey, workerId)} />
      ) : view === 'rollcall' ? (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {/* Controles de Pase de Lista */}
          <Card className="p-4 shrink-0 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="rollcall-date" className="text-xs font-bold text-slate-500 uppercase">Fecha:</label>
                <input
                  id="rollcall-date"
                  type="date"
                  value={rollCallDate}
                  onChange={e => setRollCallDate(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
                />
              </div>

              <select
                aria-label="Filtrar por sección"
                value={rollCallSection}
                onChange={e => setRollCallSection(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Todas las secciones</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>

              <select
                aria-label="Filtrar por turno"
                value={rollCallShift}
                onChange={e => setRollCallShift(e.target.value as 'ALL' | 'Mañana' | 'Tarde')}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="ALL">Todos los turnos</option>
                <option value="Mañana">Turno Mañana</option>
                <option value="Tarde">Turno Tarde</option>
              </select>

              <input
                type="search"
                value={rollCallSearch}
                onChange={e => setRollCallSearch(e.target.value)}
                placeholder="Buscar por nombre o RUT…"
                className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2 text-xs font-bold">
              <Badge>Total: {rollCallSummary.total}</Badge>
              <Badge className="bg-emerald-50 text-emerald-700">Presentes: {rollCallSummary.present}</Badge>
              <Badge className="bg-amber-50 text-amber-700">Atrasos: {rollCallSummary.late}</Badge>
              <Badge className="bg-red-50 text-red-700">Ausentes: {rollCallSummary.absent}</Badge>
              <Badge className="bg-purple-50 text-purple-700">Justificados: {rollCallSummary.justified}</Badge>
              <Badge className="bg-slate-200 text-slate-700">Sin marcar: {rollCallSummary.unmarked}</Badge>
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-gray-700">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSelectedIds(new Set(rollCallWorkers.map(w => w.id)))}
                >
                  Seleccionar todos ({rollCallWorkers.length})
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setSelectedIds(new Set(rollCallWorkers.filter(w => !attendance[w.id]?.[rollCallDate]).map(w => w.id)))
                  }
                >
                  Solo sin marcar ({rollCallSummary.unmarked})
                </Button>
                {selectedIds.size > 0 && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                      Limpiar ({selectedIds.size})
                    </Button>
                    <select
                      value={batchStatus}
                      onChange={e => setBatchStatus(e.target.value as AttendanceStatus)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs font-bold"
                    >
                      {Object.values(AttendanceStatus).map(st => (
                        <option key={st} value={st}>{STATUS_CONFIG[st].label}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={batchComment}
                      onChange={e => setBatchComment(e.target.value)}
                      placeholder="Observación lote (opcional)"
                      maxLength={APP_CONFIG.limits.maxCommentLength}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs"
                    />
                    <Button size="sm" isLoading={isRollCallSaving} onClick={() => void handleBatchRollCall(false)}>
                      Aplicar a {selectedIds.size}
                    </Button>
                    <Button size="sm" variant="danger" isLoading={isRollCallSaving} onClick={() => void handleBatchRollCall(true)}>
                      Borrar marcas
                    </Button>
                  </>
                )}
              </div>
            )}
          </Card>

          <Card className="flex-1 min-h-0 overflow-auto">
            {rollCallWorkers.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-sm">No hay trabajadores activos para los filtros seleccionados.</div>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-gray-900 text-xs uppercase font-bold text-slate-500 sticky top-0 z-10">
                  <tr>
                    {canEdit && <th className="p-3 w-10"></th>}
                    <th className="p-3">Trabajador</th>
                    <th className="p-3">Sección / Turno</th>
                    <th className="p-3">Estado del {rollCallDate}</th>
                    {canEdit && <th className="p-3">Marcación rápida</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {rollCallWorkers.map(worker => {
                    const rec = attendance[worker.id]?.[rollCallDate];
                    const conf = rec ? STATUS_CONFIG[rec.status] : null;
                    return (
                      <tr key={worker.id} className="hover:bg-slate-50/60 dark:hover:bg-gray-900/30">
                        {canEdit && (
                          <td className="p-3 text-center">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(worker.id)}
                              onChange={() => toggleSelectWorker(worker.id)}
                              aria-label={`Seleccionar a ${worker.name}`}
                            />
                          </td>
                        )}
                        <td className="p-3">
                          <div className="font-bold text-slate-800 dark:text-white">{worker.name}</div>
                          <div className="text-xs font-mono text-slate-400">{worker.rut}</div>
                        </td>
                        <td className="p-3">
                          <span
                            className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                            style={getSectionBadgeStyle(getSectionColor(worker.section, sectionItems))}
                          >
                            {worker.section}
                          </span>
                          <span className="ml-1.5 text-xs text-slate-500">{worker.shift}</span>
                        </td>
                        <td className="p-3">
                          {conf ? (
                            <div>
                              <Badge className={`${conf.style.bg} ${conf.style.text}`}>{conf.label}</Badge>
                              {rec?.comment && <p className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">{rec.comment}</p>}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400 italic">Sin registro</span>
                          )}
                        </td>
                        {canEdit && (
                          <td className="p-3">
                            <div className="flex flex-wrap gap-1">
                              {QUICK_PILLS.map(pill => {
                                const active = rec?.status === pill.status;
                                const pConf = STATUS_CONFIG[pill.status];
                                return (
                                  <button
                                    key={pill.code}
                                    type="button"
                                    title={pill.label}
                                    disabled={isRollCallSaving}
                                    onClick={() => void handleQuickMark(worker.id, pill.status)}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-black border transition-all ${active ? `${pConf.style.bg} ${pConf.style.text} ${pConf.style.border} ring-1 ring-indigo-500` : 'border-slate-200 dark:border-gray-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-700'}`}
                                  >
                                    {pill.code}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => openModal(rollCallDate, worker.id)}
                                className="px-2 py-1 rounded-lg text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-900/30"
                              >
                                Detalle
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>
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
        title={`Registro diario: ${modalWorker?.name ?? ''} · ${selectedDate ?? ''}`}
        footer={
          modalTab === 'form' ? (
            <div className="flex justify-between w-full">
              <Button
                variant="danger"
                onClick={() => {
                  if (!currentRecord) return;
                  setValidationError(null);
                  setPendingConfirmation({
                    isOpen: true,
                    title: 'Eliminar registro',
                    message: `¿Borrar el registro del ${selectedDate} para ${modalWorker?.name}?`,
                    type: 'danger',
                    action: () => executeSave(null, ''),
                  });
                }}
                disabled={!currentRecord || isSaving || useRange}
              >
                Borrar
              </Button>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setIsModalOpen(false)} disabled={isSaving}>Cancelar</Button>
                <Button onClick={handleSaveAttempt} icon="check" isLoading={isSaving}>Guardar</Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end w-full">
              <Button variant="secondary" onClick={() => setIsModalOpen(false)}>Cerrar</Button>
            </div>
          )
        }
      >
        <div className="space-y-4">
          {/* Sub-tabs: Formulario / Historial de cambios */}
          <div className="flex justify-between items-center gap-2 border-b border-slate-100 dark:border-gray-700 pb-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModalTab('form')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${modalTab === 'form' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-gray-700 dark:text-gray-300'}`}
              >
                Registro y Novedad
              </button>
              <button
                type="button"
                onClick={() => setModalTab('history')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${modalTab === 'history' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-gray-700 dark:text-gray-300'}`}
              >
                Historial de cambios ({cellHistory.length})
              </button>
            </div>
            <span className="text-[11px] font-semibold text-slate-400">
              Responsable: <strong className="text-slate-600 dark:text-gray-200">{user?.name} ({user?.username})</strong>
            </span>
          </div>

          {modalTab === 'history' ? (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {isLoadingHistory ? (
                <p className="text-xs text-slate-400 text-center py-6">Cargando historial…</p>
              ) : cellHistory.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">Sin movimientos registrados para esta fecha.</p>
              ) : (
                cellHistory.map(h => (
                  <div key={h.id} className="p-3 rounded-xl border border-slate-100 dark:border-gray-700 bg-slate-50/70 dark:bg-gray-900/40 text-xs space-y-1">
                    <div className="flex justify-between items-center">
                      <Badge className="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200">{h.action} · {h.source}</Badge>
                      <span className="text-[11px] text-slate-400">{new Date(h.changedAt).toLocaleString('es-CL')}</span>
                    </div>
                    <div className="text-slate-700 dark:text-gray-200">
                      {h.previousTypeCode || h.previousStatus ? `${h.previousTypeCode ?? h.previousStatus} → ` : ''}
                      <strong>{h.newTypeCode ?? h.newStatus ?? 'ELIMINADO'}</strong>
                      {h.section ? ` · Sección: ${h.section}` : ''}
                    </div>
                    {(h.newReason || h.newComment || h.newDocumentRef) && (
                      <div className="text-[11px] text-slate-500">
                        {h.newReason ? `Motivo: ${h.newReason} ` : ''}
                        {h.newComment ? `Obs: ${h.newComment} ` : ''}
                        {h.newDocumentRef ? `Doc: ${h.newDocumentRef}` : ''}
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400">Por: {h.changedBy ?? 'sistema'}</div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              {/* Datos del trabajador auto-cargados */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-gray-900/50 border border-slate-200 dark:border-gray-700 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Trabajador</span>
                  <span className="font-bold dark:text-white">{modalWorker?.name}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">RUT / ID</span>
                  <span className="font-mono font-semibold dark:text-gray-200">{modalWorker?.rut}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Sección ({modalSection === modalWorker?.section ? 'BD auto' : 'manual'})</span>
                  <select
                    aria-label="Sección del registro"
                    value={modalSection}
                    onChange={e => setModalSection(e.target.value)}
                    className="w-full mt-0.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-xs font-semibold"
                  >
                    {sections.map(sec => <option key={sec} value={sec}>{sec}</option>)}
                    {modalSection && !sections.includes(modalSection) && <option value={modalSection}>{modalSection}</option>}
                  </select>
                </div>
              </div>

              {validationWarning && <div className="p-3 bg-amber-50 text-amber-800 text-xs font-bold rounded-xl border border-amber-200 animate-pulse">{validationWarning}</div>}
              {validationError && <div className="p-3 bg-red-50 text-red-600 text-xs font-bold rounded-xl border border-red-200">{validationError}</div>}

              {/* Catálogo dinámico de novedades */}
              <div>
                <span className="text-[11px] font-bold uppercase text-slate-500 mb-2 block">Tipo de asistencia o inasistencia</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                  {activeCatalog.map(item => {
                    const selected = modalTypeCode === item.code && draftStatus !== null;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => {
                          setModalTypeCode(item.code);
                          setDraftStatus(item.baseStatus);
                          setValidationError(null);
                        }}
                        aria-pressed={selected}
                        className={`p-2.5 rounded-xl border-2 text-left flex items-center gap-2 transition-all ${selected ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-900/30 ring-2 ring-indigo-500/40' : 'border-slate-100 dark:border-gray-700 hover:bg-slate-50 dark:hover:bg-gray-700'}`}
                      >
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black text-white shrink-0" style={{ backgroundColor: item.color }}>
                          {item.shortCode}
                        </span>
                        <span className="font-bold text-xs dark:text-gray-200 leading-tight">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-900/50 border border-slate-200 dark:border-gray-700 space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-gray-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRange}
                    onChange={e => setUseRange(e.target.checked)}
                  />
                  Aplicar a un rango de fechas (vacaciones, licencias, permisos)
                </label>
                {useRange && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <label className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                      Hasta:
                      <input
                        type="date"
                        min={selectedDate ?? undefined}
                        value={rangeEndDate}
                        onChange={e => setRangeEndDate(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-xs"
                      />
                    </label>
                    <label className="text-xs font-semibold text-slate-500 flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipOffDays}
                        onChange={e => setSkipOffDays(e.target.checked)}
                      />
                      Omitir fines de semana y feriados
                    </label>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="attendance-reason" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">
                    Motivo {selectedCatalogItem?.requiresReason && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="attendance-reason"
                    type="text"
                    list="attendance-reasons-list"
                    value={modalReason}
                    onChange={e => { setModalReason(e.target.value); setValidationError(null); }}
                    placeholder="Ej. Control médico, permiso sindical, turno..."
                    className="w-full px-3 py-2 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                  <datalist id="attendance-reasons-list">
                    {reasonsCatalog.map(r => <option key={r} value={r} />)}
                  </datalist>
                </div>
                <div>
                  <label htmlFor="attendance-doc" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">
                    Documento justificativo {selectedCatalogItem?.requiresDocument && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="attendance-doc"
                    type="text"
                    value={modalDocumentRef}
                    onChange={e => { setModalDocumentRef(e.target.value); setValidationError(null); }}
                    placeholder="Ej. Folio IST #4821, Lic. Médica..."
                    className="w-full px-3 py-2 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="attendance-comment" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">Observaciones</label>
                <textarea
                  id="attendance-comment"
                  className="w-full p-3 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none resize-none h-20"
                  placeholder="Detalle adicional (horario de retiro/atraso, autorización, etc.)…"
                  maxLength={APP_CONFIG.limits.maxCommentLength}
                  value={comment}
                  onChange={event => { setComment(event.target.value); setValidationError(null); }}
                />
                <p className="text-[10px] text-slate-400 text-right">{comment.length}/{APP_CONFIG.limits.maxCommentLength}</p>
              </div>
            </>
          )}
        </div>
      </BaseModal>
    </div>
  );
};
