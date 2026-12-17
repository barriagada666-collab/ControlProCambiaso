import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  BaseModal,
  Button,
  Card,
  ConfirmationModal,
  Icon,
  Input,
  Toast,
} from '../../components/common/UiComponents';
import { APP_CONFIG, STATUS_CONFIG } from '../../config/appConfig';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../hooks/useToast';
import { RotatingShiftCode, AttendanceHistoryEntry, AttendanceStatus, UserRole, Worker, WorkScheduleCode } from '../../types/domain';
import { formatDateKey, parseDateKey, validateYearRange } from '../../utils/dateUtils';
import { fileToCompressedDataUrl } from '../../utils/imageUtils';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';
import {
  DAY_OF_WEEK_LABELS,
  DEFAULT_WORK_SCHEDULES,
  getInitialSectionPreset,
  ROTATING_SHIFT_CODES,
  SCHEDULE_LABELS,
  scheduleCodeToWorkerShift,
  workerShiftToScheduleCode,
} from '../../utils/scheduleEngine';
import { classifyAttendanceRecord } from '../../domain/attendanceCatalog';
import { previewWorkerDeletionApi, type WorkerDeletionPreview, type WorkerDeletionResult } from '../../services/apiClient';

type WorkersTab = 'directory' | 'bulk' | 'sections';

interface PendingConfirmation {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'danger' | 'warning' | 'info';
  action: () => void | Promise<void>;
}

const normalizeSearch = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export const WorkersHubView: React.FC = () => {
  const {
    user,
    authToken,
    workers,
    attendance,
    sections,
    sectionItems,
    catalog,
    planning,
    addWorker,
    updateWorker,
    executeWorkerDeletion,
    bulkUpdateWorkers,
    toggleWorkerActive,
    loadAttendanceHistory,
    assignWorkerSchedule,
  } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;
  const isAdmin = user?.role === UserRole.ADMIN;
  const isViewer = user?.role === UserRole.VIEWER;

  const [tab, setTab] = useState<WorkersTab>('directory');
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [shiftFilter, setShiftFilter] = useState<'ALL' | 'Mañana' | 'Tarde' | 'Noche'>('ALL');
  const [rotShiftFilter, setRotShiftFilter] = useState<'ALL' | 'NONE' | RotatingShiftCode>('ALL');
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);

  // Modal de Crear / Editar Trabajador
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<Partial<Worker>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  // Ficha Individual + Historial Individual
  const [profileWorker, setProfileWorker] = useState<Worker | null>(null);
  const [profileHistory, setProfileHistory] = useState<AttendanceHistoryEntry[]>([]);
  const [loadingProfileHistory, setLoadingProfileHistory] = useState(false);

  // Asignación / excepción individual en Ficha
  const [assignSection, setAssignSection] = useState('');
  const [assignSchedule, setAssignSchedule] = useState<WorkScheduleCode>('MANANA');
  const [assignRotShift, setAssignRotShift] = useState<RotatingShiftCode | ''>('');
  const [assignWorkDays, setAssignWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [assignValidFrom, setAssignValidFrom] = useState(() => formatDateKey(new Date()));
  const [assignValidTo, setAssignValidTo] = useState('');
  const [assignIsException, setAssignIsException] = useState(false);
  const [assignReason, setAssignReason] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);

  // Acciones Masivas
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchSection, setBatchSection] = useState('');
  const [batchShift, setBatchShift] = useState<'' | 'Mañana' | 'Tarde' | 'Noche'>('');
  const [batchRotShift, setBatchRotShift] = useState<'' | 'CLEAR' | RotatingShiftCode>('');
  const [isBulkBusy, setIsBulkBusy] = useState(false);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  // Eliminación controlada (lógica o definitiva)
  const [deletionOpen, setDeletionOpen] = useState(false);
  const [deletionTargetIds, setDeletionTargetIds] = useState<string[]>([]);
  const [deletionPreview, setDeletionPreview] = useState<WorkerDeletionPreview | null>(null);
  const [deletionLoading, setDeletionLoading] = useState(false);
  const [deletionMode, setDeletionMode] = useState<'LOGICAL' | 'PHYSICAL'>('LOGICAL');
  const [deletionHistoryPolicy, setDeletionHistoryPolicy] = useState<'ANONYMIZE' | 'PRESERVE'>('ANONYMIZE');
  const [deletionReason, setDeletionReason] = useState('');
  const [deletionAck, setDeletionAck] = useState(false);
  const [deletionConfirmation, setDeletionConfirmation] = useState('');
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionResult, setDeletionResult] = useState<WorkerDeletionResult | null>(null);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [search, sectionFilter, shiftFilter, rotShiftFilter, statusFilter, tab]);

  const scheduleMetaByCode = useMemo(() => {
    const list = planning.workSchedules.length > 0 ? planning.workSchedules : DEFAULT_WORK_SCHEDULES;
    return new Map(list.map(s => [s.code, s]));
  }, [planning.workSchedules]);

  const filteredWorkers = useMemo(() => {
    const term = normalizeSearch(search);
    const rutTerm = search.replace(/[^0-9kK]/g, '').toUpperCase();
    return workers.filter(w => {
      if (statusFilter === 'active' && !w.active) return false;
      if (statusFilter === 'archived' && w.active) return false;
      if (sectionFilter && w.section.toLowerCase() !== sectionFilter.toLowerCase()) return false;
      if (shiftFilter !== 'ALL' && w.shift !== shiftFilter) return false;
      if (rotShiftFilter === 'NONE' && w.rotatingShiftCode) return false;
      if (rotShiftFilter !== 'ALL' && rotShiftFilter !== 'NONE' && w.rotatingShiftCode !== rotShiftFilter) return false;
      if (!term) return true;
      return (
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        normalizeSearch(w.jobTitle).includes(term) ||
        (rutTerm.length > 0 && cleanRut(w.rut).includes(rutTerm))
      );
    });
  }, [workers, statusFilter, sectionFilter, shiftFilter, rotShiftFilter, search]);

  const pageSize = APP_CONFIG.limits.workersPageSize;
  const totalPages = Math.max(1, Math.ceil(filteredWorkers.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedWorkers = useMemo(
    () => filteredWorkers.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredWorkers, safePage, pageSize]
  );

  const selectedInFilterCount = useMemo(
    () => filteredWorkers.reduce((acc, w) => acc + (selectedIds.has(w.id) ? 1 : 0), 0),
    [filteredWorkers, selectedIds]
  );
  const selectedOutsideFilterCount = selectedIds.size - selectedInFilterCount;

  const deletionExpectedConfirmation = deletionPreview
    ? deletionMode === 'PHYSICAL'
      ? deletionPreview.confirmation.physical
      : deletionPreview.confirmation.logical
    : '';

  const sectionSummary = useMemo(() => {
    const map = new Map<string, { name: string; color: string; active: number; archived: number; totalRecords: number }>();
    for (const s of sections) {
      map.set(s.toLowerCase(), {
        name: s,
        color: getSectionColor(s, sectionItems),
        active: 0,
        archived: 0,
        totalRecords: 0,
      });
    }
    for (const w of workers) {
      const key = w.section.toLowerCase();
      const entry = map.get(key) ?? {
        name: w.section,
        color: getSectionColor(w.section, sectionItems),
        active: 0,
        archived: 0,
        totalRecords: 0,
      };
      if (w.active) entry.active++;
      else entry.archived++;
      entry.totalRecords += Object.keys(attendance[w.id] ?? {}).length;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name, 'es'));
  }, [sections, sectionItems, workers, attendance]);

  const openCreateModal = () => {
    setEditingWorker({
      shift: 'Mañana',
      scheduleCode: 'MANANA',
      rotatingShiftCode: null,
      section: sections[0] ?? 'Extrusión',
      hireDate: formatDateKey(new Date()),
    });
    setFormErrors({});
    setFormModalOpen(true);
  };

  const openEditModal = (worker: Worker) => {
    setEditingWorker({
      ...worker,
      scheduleCode: worker.scheduleCode ?? workerShiftToScheduleCode(worker.shift),
      rotatingShiftCode: worker.rotatingShiftCode ?? null,
    });
    setFormErrors({});
    setFormModalOpen(true);
  };

  const openProfile = async (worker: Worker) => {
    setProfileWorker(worker);
    setAssignSection(worker.section);
    setAssignSchedule(worker.scheduleCode ?? workerShiftToScheduleCode(worker.shift));
    setAssignRotShift(worker.rotatingShiftCode ?? '');
    const secCfg = planning.sectionSchedules.find(s => s.sectionName.toLowerCase() === worker.section.toLowerCase())
      ?? getInitialSectionPreset(worker.section);
    const activeDays = DAY_OF_WEEK_LABELS.filter(d => !secCfg.weeklyMatrix[d.key]?.isRestDay).map(d => d.num);
    setAssignWorkDays(activeDays);
    setAssignValidFrom(formatDateKey(new Date()));
    setAssignValidTo('');
    setAssignIsException(false);
    setAssignReason('');
    setLoadingProfileHistory(true);
    try {
      const history = await loadAttendanceHistory({ workerId: worker.id, limit: 30 });
      setProfileHistory(history);
    } catch {
      setProfileHistory([]);
    } finally {
      setLoadingProfileHistory(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessingPhoto(true);
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setEditingWorker(prev => ({ ...prev, photo: dataUrl }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'No se pudo procesar la foto.', 'error');
    } finally {
      setIsProcessingPhoto(false);
    }
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isSaving) return;

    const errors: Record<string, string> = {};
    const rutErr = getRutError(editingWorker.rut ?? '');
    if (rutErr) errors.rut = rutErr;
    const formattedRut = formatRut(editingWorker.rut ?? '');
    const duplicate = workers.find(
      w => cleanRut(w.rut) === cleanRut(formattedRut) && w.id !== editingWorker.id
    );
    if (duplicate) errors.rut = `RUT ya asignado a ${duplicate.name}.`;

    const name = (editingWorker.name ?? '').trim();
    if (name.length < 3) errors.name = 'Ingresa nombre completo (mín. 3 caracteres).';

    const section = (editingWorker.section ?? '').trim();
    if (!section) errors.section = 'Selecciona una sección.';

    const jobTitle = (editingWorker.jobTitle ?? '').trim();
    if (jobTitle.length < 2) errors.jobTitle = 'Ingresa el cargo.';

    const hireDate = (editingWorker.hireDate ?? '').trim();
    const parsedDate = parseDateKey(hireDate);
    if (!parsedDate || !validateYearRange(parsedDate)) errors.hireDate = 'Fecha de ingreso inválida.';

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setIsSaving(true);
    try {
      const nextSchedule: WorkScheduleCode =
        editingWorker.scheduleCode ?? workerShiftToScheduleCode(editingWorker.shift);
      const nextShiftLabel = scheduleCodeToWorkerShift(nextSchedule);
      const payload: Omit<Worker, 'id' | 'active'> = {
        rut: formattedRut,
        name,
        section,
        department: editingWorker.department?.trim() ?? '',
        jobTitle,
        hireDate,
        photo: editingWorker.photo,
        shift: nextShiftLabel,
        scheduleCode: nextSchedule,
        rotatingShiftCode: editingWorker.rotatingShiftCode ?? null,
      };

      const ok = editingWorker.id
        ? await updateWorker({ ...(editingWorker as Worker), ...payload })
        : await addWorker(payload);

      if (ok) {
        showToast(editingWorker.id ? 'Ficha actualizada' : 'Trabajador registrado', 'success');
        setFormModalOpen(false);
      } else {
        showToast('No se pudo guardar la ficha del trabajador.', 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runBulkPatch = async (
    patch: {
      section?: string;
      shift?: 'Mañana' | 'Tarde' | 'Noche';
      scheduleCode?: WorkScheduleCode;
      rotatingShiftCode?: RotatingShiftCode | null;
      active?: boolean;
    },
    label: string
  ) => {
    if (!canEdit || selectedIds.size === 0 || isBulkBusy) return;
    setIsBulkBusy(true);
    try {
      const count = await bulkUpdateWorkers([...selectedIds], patch);
      if (count > 0) {
        showToast(`${label}: ${count} trabajador(es) actualizados.`, 'success');
        setSelectedIds(new Set());
      } else {
        showToast('No se aplicaron cambios masivos.', 'error');
      }
    } finally {
      setIsBulkBusy(false);
    }
  };

  const openDeletionModal = async (ids: string[]) => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    setDeletionTargetIds(unique);
    setDeletionOpen(true);
    setDeletionLoading(true);
    setDeletionPreview(null);
    setDeletionResult(null);
    setDeletionMode('LOGICAL');
    setDeletionHistoryPolicy('ANONYMIZE');
    setDeletionReason('');
    setDeletionAck(false);
    setDeletionConfirmation('');
    try {
      if (authToken) {
        const preview = await previewWorkerDeletionApi(authToken, unique);
        setDeletionPreview(preview);
        if (preview.workers.length > 0 && preview.workers.every(w => w.recommendedMode === 'PHYSICAL')) {
          setDeletionMode('PHYSICAL');
        }
      } else {
        const selected = workers.filter(w => unique.includes(w.id));
        setDeletionPreview({
          generatedAt: new Date().toISOString(),
          requestedCount: unique.length,
          foundCount: selected.length,
          missingIds: [],
          workers: selected.map(w => ({
            id: w.id,
            rut: w.rut,
            name: w.name,
            section: w.section,
            active: w.active,
            deletedAt: null,
            dependencies: { attendanceRecords: 0, attendanceHistory: 0, workerAssignments: 0, scheduleExceptions: 0, importBatchReferences: 0 },
            totalRelations: 0,
            recommendedMode: 'PHYSICAL' as const,
            warnings: ['Modo local: no hay respaldo del servidor disponible.'],
          })),
          totals: { attendanceRecords: 0, attendanceHistory: 0, workerAssignments: 0, scheduleExceptions: 0, importBatchReferences: 0 },
          confirmation: { logical: `DESACTIVAR ${selected.length}`, physical: `ELIMINAR ${selected.length}` },
        });
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo preparar la eliminación.', 'error');
      setDeletionOpen(false);
    } finally {
      setDeletionLoading(false);
    }
  };

  const runDeletion = async () => {
    if (!deletionPreview || deletionBusy) return;
    const expected = deletionMode === 'PHYSICAL' ? deletionPreview.confirmation.physical : deletionPreview.confirmation.logical;
    if (deletionConfirmation.trim().toUpperCase() !== expected) {
      showToast(`Escribe exactamente "${expected}" para confirmar.`, 'error');
      return;
    }
    if (deletionReason.trim().length < 5) {
      showToast('Indica un motivo de al menos 5 caracteres.', 'error');
      return;
    }
    if (!deletionAck) {
      showToast('Debes reconocer las dependencias afectadas.', 'error');
      return;
    }
    setDeletionBusy(true);
    try {
      const result = await executeWorkerDeletion({
        workerIds: deletionTargetIds,
        mode: deletionMode,
        reason: deletionReason.trim(),
        confirmation: deletionConfirmation.trim().toUpperCase(),
        historyPolicy: deletionMode === 'PHYSICAL' ? deletionHistoryPolicy : 'ANONYMIZE',
        acknowledgeDependencies: true,
      });
      if (result) {
        setDeletionResult(result);
        setSelectedIds(new Set());
        showToast(
          deletionMode === 'PHYSICAL'
            ? `Eliminación definitiva completada: ${result.affected} trabajador(es).`
            : `Desactivación con eliminación lógica completada: ${result.affected} trabajador(es).`,
          'success'
        );
      } else {
        showToast('No se pudo ejecutar la eliminación.', 'error');
      }
    } finally {
      setDeletionBusy(false);
    }
  };

  const profileStats = useMemo(() => {
    if (!profileWorker) return null;
    const records = Object.values(attendance[profileWorker.id] ?? {});
    const counts: Record<AttendanceStatus, number> = {
      [AttendanceStatus.PRESENT]: 0,
      [AttendanceStatus.ABSENT]: 0,
      [AttendanceStatus.LATE]: 0,
      [AttendanceStatus.LICENSE]: 0,
      [AttendanceStatus.VACATION]: 0,
      [AttendanceStatus.PERMIT]: 0,
      [AttendanceStatus.LIB]: 0,
      [AttendanceStatus.PC]: 0,
    };
    records.forEach(r => {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
    });
    return { total: records.length, counts, recent: records.sort((a, b) => b.dateKey.localeCompare(a.dateKey)).slice(0, 12) };
  }, [profileWorker, attendance]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-800 dark:text-white flex items-center gap-2">
            <Icon name="users" className="w-6 h-6 text-indigo-600" />
            Directorio de Trabajadores y Fichas
          </h2>
          <p className="text-slate-500 dark:text-gray-400 text-sm">
            Listado operativo, fichas individuales, historial de novedades, secciones y acciones por lote.
          </p>
        </div>
        {canEdit && (
          <Button icon="plus" onClick={openCreateModal}>
            Nuevo Trabajador
          </Button>
        )}
      </div>

      {/* Sub-navegación del módulo */}
      <div className="flex flex-wrap gap-2 bg-white dark:bg-gray-800 p-1.5 rounded-2xl border border-slate-100 dark:border-gray-700 w-fit">
        {[
          { id: 'directory' as const, label: 'Listado y Fichas', icon: 'users' },
          ...(canEdit ? [{ id: 'bulk' as const, label: 'Acciones Masivas', icon: 'grid' }] : []),
          { id: 'sections' as const, label: 'Secciones', icon: 'chart' },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all ${
              tab === t.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-700'
            }`}
          >
            <Icon name={t.icon} className="w-4 h-4" />
            {t.label}
          </button>
        ))}
      </div>

      {(tab === 'directory' || tab === 'bulk') && (
        <>
          {/* Filtros combinables */}
          <Card className="p-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-4 relative">
                <Icon name="search" className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={e => { setSearch(e.target.value); setPage(1); }}
                  placeholder="Buscar por nombre, RUT, cargo o sección..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm outline-none focus:border-indigo-500"
                />
              </div>
              <div className="md:col-span-3">
                <select
                  aria-label="Filtrar por sección"
                  value={sectionFilter}
                  onChange={e => { setSectionFilter(e.target.value); setPage(1); }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value="">Todas las secciones ({sections.length})</option>
                  {sections.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div className="md:col-span-3">
                <select
                  aria-label="Filtrar por jornada"
                  value={shiftFilter}
                  onChange={e => { setShiftFilter(e.target.value as 'ALL' | 'Mañana' | 'Tarde' | 'Noche'); setPage(1); }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value="ALL">Jornada: Todas</option>
                  <option value="Mañana">Mañana</option>
                  <option value="Tarde">Tarde</option>
                  <option value="Noche">Noche</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Filtrar por turno rotativo"
                  value={rotShiftFilter}
                  onChange={e => { setRotShiftFilter(e.target.value as 'ALL' | 'NONE' | RotatingShiftCode); setPage(1); }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value="ALL">Turno: Todos</option>
                  <option value="NONE">Sin turno</option>
                  {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
                </select>
              </div>
              <div className="md:col-span-3">
                <select
                  aria-label="Filtrar por vigencia"
                  value={statusFilter}
                  onChange={e => { setStatusFilter(e.target.value as 'active' | 'archived' | 'all'); setPage(1); }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value="active">Activos ({workers.filter(w => w.active).length})</option>
                  <option value="archived">Inactivos ({workers.filter(w => !w.active).length})</option>
                  <option value="all">Todos ({workers.length})</option>
                </select>
              </div>
              {tab === 'directory' && (
                <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-2">
                  {canEdit ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedIds(new Set(pagedWorkers.map(w => w.id)))}
                      >
                        Sel. página ({pagedWorkers.length})
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={filteredWorkers.length === 0}
                        onClick={() => setSelectedIds(new Set(filteredWorkers.map(w => w.id)))}
                      >
                        Sel. resultados ({filteredWorkers.length})
                      </Button>
                      {selectedIds.size > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                          Limpiar ({selectedIds.size})
                        </Button>
                      )}
                    </div>
                  ) : <span />}
                  <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      title="Vista tarjetas"
                      aria-label="Vista tarjetas"
                      aria-pressed={viewMode === 'grid'}
                      className={`p-2 rounded-lg border ${viewMode === 'grid' ? 'bg-sky-50 border-sky-400 text-[#0c4a6e] dark:bg-sky-900/40 dark:border-sky-700 dark:text-sky-200' : 'border-slate-300 dark:border-gray-600 text-slate-600 dark:text-slate-300'}`}
                    >
                      <Icon name="grid" className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      title="Vista tabla"
                      aria-label="Vista tabla"
                      aria-pressed={viewMode === 'list'}
                      className={`p-2 rounded-lg border ${viewMode === 'list' ? 'bg-sky-50 border-sky-400 text-[#0c4a6e] dark:bg-sky-900/40 dark:border-sky-700 dark:text-sky-200' : 'border-slate-300 dark:border-gray-600 text-slate-600 dark:text-slate-300'}`}
                    >
                      <Icon name="list" className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </Card>

          {(tab === 'bulk' || selectedIds.size > 0) && canEdit && (
            <Card className="p-4 border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-900/10">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm font-bold text-slate-700 dark:text-gray-200">
                  Seleccionados: <span className="text-indigo-600 font-black">{selectedIds.size}</span>
                  {selectedOutsideFilterCount > 0 && (
                    <span className="ml-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                      ({selectedOutsideFilterCount} fuera del filtro actual)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedIds(new Set(pagedWorkers.map(w => w.id)))}
                  >
                    Seleccionar página
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={filteredWorkers.length === 0}
                    onClick={() => setSelectedIds(new Set(filteredWorkers.map(w => w.id)))}
                  >
                    Seleccionar resultados ({filteredWorkers.length})
                  </Button>
                  {selectedOutsideFilterCount > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setSelectedIds(prev => {
                          const next = new Set(prev);
                          const visible = new Set(filteredWorkers.map(w => w.id));
                          for (const id of prev) if (!visible.has(id)) next.delete(id);
                          return next;
                        })
                      }
                    >
                      Quitar no visibles
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                    Limpiar selección
                  </Button>
                  <select
                    aria-label="Nueva sección masiva"
                    value={batchSection}
                    onChange={e => setBatchSection(e.target.value)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                  >
                    <option value="">Cambiar sección a...</option>
                    {sections.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={!batchSection || selectedIds.size === 0 || isBulkBusy}
                    onClick={() => {
                      const selWorkers = workers.filter(w => selectedIds.has(w.id));
                      const origSections = [...new Set(selWorkers.map(w => w.section))].slice(0, 4).join(', ');
                      setPendingConfirm({
                        isOpen: true,
                        title: 'Confirmar cambio masivo de sección',
                        message: `Trabajadores seleccionados: ${selWorkers.length} (${selWorkers.slice(0, 3).map(w => w.name).join(', ')}${selWorkers.length > 3 ? '…' : ''}). Sección actual: [${origSections}] → Nuevo valor: "${batchSection}".`,
                        type: 'info',
                        action: () => runBulkPatch({ section: batchSection }, `Sección cambiada a ${batchSection}`),
                      });
                    }}
                  >
                    Aplicar Sección
                  </Button>
                  <select
                    aria-label="Nueva jornada masiva"
                    value={batchShift}
                    onChange={e => setBatchShift(e.target.value as '' | 'Mañana' | 'Tarde' | 'Noche')}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                  >
                    <option value="">Cambiar jornada...</option>
                    <option value="Mañana">Mañana</option>
                    <option value="Tarde">Tarde</option>
                    <option value="Noche">Noche</option>
                  </select>
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={!batchShift || selectedIds.size === 0 || isBulkBusy}
                    onClick={() => {
                      if (!batchShift) return;
                      const selWorkers = workers.filter(w => selectedIds.has(w.id));
                      const origShifts = [...new Set(selWorkers.map(w => w.shift))].slice(0, 4).join(', ');
                      const targetShift = batchShift;
                      setPendingConfirm({
                        isOpen: true,
                        title: 'Confirmar cambio masivo de jornada',
                        message: `Trabajadores seleccionados: ${selWorkers.length} (${selWorkers.slice(0, 3).map(w => w.name).join(', ')}${selWorkers.length > 3 ? '…' : ''}). Jornada actual: [${origShifts}] → Nueva jornada: "${targetShift}".`,
                        type: 'info',
                        action: () => runBulkPatch({ shift: targetShift, scheduleCode: workerShiftToScheduleCode(targetShift) }, `Jornada cambiada a ${targetShift}`),
                      });
                    }}
                  >
                    Aplicar Jornada
                  </Button>
                  <select
                    aria-label="Nuevo turno rotativo masivo"
                    value={batchRotShift}
                    onChange={e => setBatchRotShift(e.target.value as '' | 'CLEAR' | RotatingShiftCode)}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                  >
                    <option value="">Cambiar turno A/B/C/D...</option>
                    <option value="CLEAR">Sin turno asignado</option>
                    {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
                  </select>
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={!batchRotShift || selectedIds.size === 0 || isBulkBusy}
                    onClick={() => {
                      if (!batchRotShift) return;
                      const selWorkers = workers.filter(w => selectedIds.has(w.id));
                      const origShifts = [...new Set(selWorkers.map(w => w.rotatingShiftCode ?? 'Sin turno'))].slice(0, 4).join(', ');
                      const nextRot = batchRotShift === 'CLEAR' ? null : batchRotShift;
                      setPendingConfirm({
                        isOpen: true,
                        title: 'Confirmar cambio masivo de turno rotativo',
                        message: `Trabajadores seleccionados: ${selWorkers.length} (${selWorkers.slice(0, 3).map(w => w.name).join(', ')}${selWorkers.length > 3 ? '…' : ''}). Turno actual: [${origShifts}] → Nuevo valor: "${nextRot ? `Turno ${nextRot}` : 'Sin turno asignado'}".`,
                        type: 'info',
                        action: () =>
                          runBulkPatch(
                            { rotatingShiftCode: nextRot },
                            nextRot ? `Turno cambiado a ${nextRot}` : 'Turno rotativo limpiado'
                          ),
                      });
                    }}
                  >
                    Aplicar Turno
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={selectedIds.size === 0 || isBulkBusy}
                    onClick={() => {
                      const selWorkers = workers.filter(w => selectedIds.has(w.id));
                      setPendingConfirm({
                        isOpen: true,
                        title: 'Desactivar trabajadores seleccionados',
                        message: `¿Desactivar ${selWorkers.length} trabajador(es) (${selWorkers.slice(0, 3).map(w => w.name).join(', ')}${selWorkers.length > 3 ? '…' : ''})? Activo → Inactivo (conserva historial).`,
                        type: 'warning',
                        action: () => runBulkPatch({ active: false }, 'Trabajadores desactivados'),
                      });
                    }}
                  >
                    Desactivar lote
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={selectedIds.size === 0 || isBulkBusy}
                    onClick={() => {
                      const selWorkers = workers.filter(w => selectedIds.has(w.id));
                      setPendingConfirm({
                        isOpen: true,
                        title: 'Reactivar trabajadores seleccionados',
                        message: `¿Reactivar ${selWorkers.length} trabajador(es) (${selWorkers.slice(0, 3).map(w => w.name).join(', ')}${selWorkers.length > 3 ? '…' : ''})? Volverán a los selectores y listados operativos.`,
                        type: 'info',
                        action: () => runBulkPatch({ active: true }, 'Trabajadores reactivados'),
                      });
                    }}
                  >
                    Reactivar lote
                  </Button>
                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={selectedIds.size === 0 || isBulkBusy}
                      onClick={() => void openDeletionModal([...selectedIds])}
                    >
                      Eliminar definitivamente
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* Lista o Tarjetas */}
          {pagedWorkers.length === 0 ? (
            <Card className="p-10 text-center text-slate-400">
              No se encontraron trabajadores con los filtros aplicados.
            </Card>
          ) : viewMode === 'grid' && tab === 'directory' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {pagedWorkers.map(w => {
                const secColor = getSectionColor(w.section, sectionItems);
                const isSelected = selectedIds.has(w.id);
                return (
                  <Card
                    key={w.id}
                    className={`p-4 hover:shadow-md transition-all border-l-4 ${isSelected ? 'ring-2 ring-[#0c4a6e]/40 dark:ring-sky-500/40 bg-sky-50/40 dark:bg-sky-900/15' : ''} ${!w.active ? 'opacity-70' : ''}`}
                    style={{ borderLeftColor: secColor }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {canEdit && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(w.id)}
                            aria-label={`Seleccionar ${w.name}`}
                            className="w-4 h-4 accent-[#0c4a6e] rounded shrink-0"
                          />
                        )}
                        {w.photo ? (
                          <img src={w.photo} alt={w.name} className="w-12 h-12 rounded-2xl object-cover shrink-0 border border-slate-200" />
                        ) : (
                          <div
                            className="w-12 h-12 rounded-2xl flex items-center justify-center font-black text-white shrink-0"
                            style={{ backgroundColor: secColor }}
                          >
                            {w.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <h3 className="font-bold text-slate-800 dark:text-white truncate">{w.name}</h3>
                          <p className="text-xs font-mono text-slate-600 dark:text-slate-300">{w.rut}</p>
                        </div>
                      </div>
                      <Badge tone={w.active ? 'active' : 'inactive'}>
                        {w.active ? 'Activo' : 'Inactivo'}
                      </Badge>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className="px-2.5 py-0.5 rounded-full font-bold border"
                        style={getSectionBadgeStyle(secColor)}
                      >
                        {w.section}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-gray-700 text-slate-600 dark:text-gray-300 font-semibold">
                        {w.jobTitle || 'Sin cargo'}
                      </span>
                      <span className="text-slate-500 font-semibold">Jornada {w.shift}</span>
                      {w.rotatingShiftCode && (
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-200 font-black">
                          Turno {w.rotatingShiftCode}
                        </span>
                      )}
                    </div>

                    <div className="divider-fade my-3" />
                    <div className="flex items-center justify-between gap-2">
                      <Button size="sm" variant="soft" onClick={() => void openProfile(w)}>
                        Ver ficha e historial
                      </Button>
                      {canEdit && (
                        <div className="flex items-center gap-1">
                          <Button size="sm" variant="ghost" onClick={() => openEditModal(w)} aria-label={`Editar ${w.name}`}>
                            <Icon name="edit" className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`${w.active ? 'Desactivar' : 'Reactivar'} ${w.name}`}
                            onClick={() =>
                              setPendingConfirm({
                                isOpen: true,
                                title: w.active ? 'Desactivar trabajador' : 'Reactivar trabajador',
                                message: `¿Confirmas ${w.active ? 'desactivar' : 'reactivar'} a ${w.name}?`,
                                type: w.active ? 'warning' : 'info',
                                action: async () => {
                                  const ok = await toggleWorkerActive(w.id);
                                  showToast(ok ? 'Estado actualizado' : 'No se pudo actualizar', ok ? 'success' : 'error');
                                },
                              })
                            }
                          >
                            <Icon name={w.active ? 'archive' : 'undo'} className="w-4 h-4" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-100/90 dark:bg-gray-700/70 text-xs uppercase text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-gray-700">
                    <tr>
                      {canEdit && (
                        <th className="p-3 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={pagedWorkers.length > 0 && pagedWorkers.every(w => selectedIds.has(w.id))}
                            onChange={e =>
                              setSelectedIds(e.target.checked ? new Set(pagedWorkers.map(w => w.id)) : new Set())
                            }
                            aria-label="Seleccionar página actual"
                            className="w-4 h-4 accent-[#0c4a6e] rounded"
                          />
                        </th>
                      )}
                      <th className="px-2 py-2.5">Trabajador</th>
                      <th className="px-1.5 py-2.5">RUT</th>
                      <th className="px-1.5 py-2.5">Sección</th>
                      <th className="hidden xl:table-cell px-1.5 py-2.5">Cargo</th>
                      <th className="px-1.5 py-2.5">Jornada</th>
                      <th className="px-1.5 py-2.5">Estado</th>
                      <th className="sticky right-0 z-10 bg-slate-100 dark:bg-gray-900 border-l border-slate-200 dark:border-gray-700 px-2 py-2.5 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedWorkers.map(w => {
                      const secColor = getSectionColor(w.section, sectionItems);
                      const isRowSel = selectedIds.has(w.id);
                      return (
                        <tr key={w.id} className={`group border-b border-slate-200/60 dark:border-gray-700/60 hover:bg-slate-50 dark:hover:bg-gray-700/30 ${isRowSel ? 'bg-sky-50/70 dark:bg-sky-900/20' : ''}`}>
                          {canEdit && (
                            <td className="px-2 py-2 text-center w-8">
                              <input
                                type="checkbox"
                                checked={isRowSel}
                                onChange={() => toggleSelect(w.id)}
                                aria-label={`Seleccionar ${w.name}`}
                                className="w-4 h-4 accent-[#0c4a6e] rounded"
                              />
                            </td>
                          )}
                          <td className="px-2 py-2 font-bold text-slate-800 dark:text-white min-w-[155px] max-w-[195px]">
                            <div className="truncate" title={w.name}>{w.name}</div>
                            {w.jobTitle && (
                              <div className="xl:hidden text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                                {w.jobTitle}
                              </div>
                            )}
                          </td>
                          <td className="px-1.5 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">{w.rut}</td>
                          <td className="px-1.5 py-2 whitespace-nowrap">
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-bold border"
                              style={getSectionBadgeStyle(secColor)}
                            >
                              {w.section}
                            </span>
                          </td>
                          <td className="hidden xl:table-cell px-1.5 py-2 text-slate-600 dark:text-gray-300 max-w-[110px] truncate">{w.jobTitle || '—'}</td>
                          <td className="px-1.5 py-2 text-[11px] font-semibold whitespace-nowrap">
                            <span>{w.shift}</span>
                            {w.rotatingShiftCode && (
                              <span className="ml-1 px-1 py-0.5 rounded bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-200 font-black">
                                {w.rotatingShiftCode}
                              </span>
                            )}
                          </td>
                          <td className="px-1.5 py-2 whitespace-nowrap">
                            <Badge tone={w.active ? 'active' : 'inactive'}>
                              {w.active ? 'Activo' : 'Inactivo'}
                            </Badge>
                          </td>
                          <td className={`sticky right-0 z-10 border-l border-slate-200/80 dark:border-gray-700/80 px-1.5 py-2 text-right whitespace-nowrap ${isRowSel ? 'bg-sky-50 dark:bg-gray-800' : 'bg-white dark:bg-gray-800'} group-hover:bg-slate-50 dark:group-hover:bg-gray-750`}>
                            <div className="inline-flex items-center gap-0.5">
                              <Button size="sm" variant="ghost" className="!px-1.5 !py-1 text-xs" onClick={() => void openProfile(w)}>
                                Ficha
                              </Button>
                              {canEdit && (
                                <Button size="sm" variant="ghost" className="!px-1.5 !py-1 text-xs" onClick={() => openEditModal(w)}>
                                  Editar
                                </Button>
                              )}
                              {isAdmin && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  icon="trash"
                                  aria-label={`Eliminar ${w.name}`}
                                  title="Eliminar trabajador (con vista previa de dependencias)"
                                  className="!px-2 !py-1.5"
                                  onClick={() => void openDeletionModal([w.id])}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* Paginación */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Mostrando {pagedWorkers.length} de {filteredWorkers.length} trabajadores</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>
                  Anterior
                </Button>
                <span className="font-bold">Página {safePage} / {totalPages}</span>
                <Button size="sm" variant="secondary" disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'sections' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sectionSummary.map(item => (
            <Card key={item.name} className="p-5 border-t-4" style={{ borderTopColor: item.color }}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <span
                  className="px-3 py-1 rounded-full text-sm font-black border"
                  style={getSectionBadgeStyle(item.color)}
                >
                  {item.name}
                </span>
                <span className="text-xs font-mono text-slate-400">{item.color}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center mt-4">
                <div className="bg-slate-50 dark:bg-gray-900 rounded-xl p-2">
                  <div className="text-lg font-black text-slate-800 dark:text-white">{item.active}</div>
                  <div className="text-[11px] text-slate-500">Activos</div>
                </div>
                <div className="bg-slate-50 dark:bg-gray-900 rounded-xl p-2">
                  <div className="text-lg font-black text-slate-500">{item.archived}</div>
                  <div className="text-[11px] text-slate-500">Inactivos</div>
                </div>
                <div className="bg-slate-50 dark:bg-gray-900 rounded-xl p-2">
                  <div className="text-lg font-black text-indigo-600">{item.totalRecords}</div>
                  <div className="text-[11px] text-slate-500">Registros</div>
                </div>
              </div>
              <Button
                size="sm"
                variant="soft"
                className="w-full mt-4"
                onClick={() => {
                  setSectionFilter(item.name);
                  setPage(1);
                  setTab('directory');
                }}
              >
                Ver trabajadores de {item.name}
              </Button>
            </Card>
          ))}
        </div>
      )}

      {/* Modal Ficha Crear / Editar */}
      <BaseModal
        isOpen={formModalOpen}
        onClose={() => { if (!isSaving && !isProcessingPhoto) setFormModalOpen(false); }}
        title={editingWorker.id ? `Editar ficha: ${editingWorker.name}` : 'Registrar nuevo trabajador'}
      >
        <form onSubmit={handleSaveWorker} className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-gray-700 overflow-hidden flex items-center justify-center border border-slate-200 dark:border-gray-600">
              {editingWorker.photo ? (
                <img src={editingWorker.photo} alt="Foto" className="w-full h-full object-cover" />
              ) : (
                <Icon name="camera" className="w-6 h-6 text-slate-500 dark:text-slate-300" />
              )}
            </div>
            <div>
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer">
                <Icon name="camera" className="w-4 h-4" />
                {isProcessingPhoto ? 'Procesando...' : 'Subir foto opcional'}
                <input type="file" accept="image/*" className="hidden" disabled={isSaving || isProcessingPhoto} onChange={handlePhotoUpload} />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              label="RUT"
              value={editingWorker.rut ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, rut: e.target.value }))}
              placeholder="12.345.678-9"
              error={formErrors.rut}
            />
            <Input
              label="Nombre completo"
              value={editingWorker.name ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, name: e.target.value }))}
              placeholder="Nombre y Apellido"
              error={formErrors.name}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="worker-section-select" className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1.5">Sección</label>
              <select
                id="worker-section-select"
                value={editingWorker.section ?? ''}
                onChange={e => setEditingWorker(prev => ({ ...prev, section: e.target.value }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
              >
                {editingWorker.section && !sections.includes(editingWorker.section) && (
                  <option value={editingWorker.section}>{editingWorker.section} (legada)</option>
                )}
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              {formErrors.section && <p className="text-xs text-red-600 dark:text-red-300 font-bold mt-1">{formErrors.section}</p>}
            </div>
            <Input
              label="Departamento / Área"
              value={editingWorker.department ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, department: e.target.value }))}
              placeholder="Ej: Planta Sellado"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Input
              label="Cargo"
              value={editingWorker.jobTitle ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, jobTitle: e.target.value }))}
              placeholder="Ej: Operador"
              error={formErrors.jobTitle}
            />
            <Input
              label="Fecha de ingreso"
              type="date"
              value={editingWorker.hireDate ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, hireDate: e.target.value }))}
              error={formErrors.hireDate}
            />
            <div>
              <label htmlFor="worker-schedule-select" className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Jornada</label>
              <select
                id="worker-schedule-select"
                value={editingWorker.scheduleCode ?? workerShiftToScheduleCode(editingWorker.shift)}
                onChange={e => {
                  const sc = e.target.value as WorkScheduleCode;
                  setEditingWorker(prev => ({ ...prev, scheduleCode: sc, shift: scheduleCodeToWorkerShift(sc) }));
                }}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
              >
                <option value="MANANA">Mañana ({scheduleMetaByCode.get('MANANA')?.startTime ?? '07:00'}–{scheduleMetaByCode.get('MANANA')?.endTime ?? '15:00'})</option>
                <option value="TARDE">Tarde ({scheduleMetaByCode.get('TARDE')?.startTime ?? '15:00'}–{scheduleMetaByCode.get('TARDE')?.endTime ?? '23:00'})</option>
                <option value="NOCHE">Noche ({scheduleMetaByCode.get('NOCHE')?.startTime ?? '23:00'}–{scheduleMetaByCode.get('NOCHE')?.endTime ?? '07:00'})</option>
              </select>
            </div>
            <div>
              <label htmlFor="worker-rot-shift-select" className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Turno Rotativo (A–D)</label>
              <select
                id="worker-rot-shift-select"
                value={editingWorker.rotatingShiftCode ?? ''}
                onChange={e => setEditingWorker(prev => ({ ...prev, rotatingShiftCode: (e.target.value || null) as RotatingShiftCode | null }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
              >
                <option value="">Sin turno asignado</option>
                {ROTATING_SHIFT_CODES.map(c => (
                  <option key={c} value={c}>Turno {c}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="divider-fade my-2" />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setFormModalOpen(false)} disabled={isSaving || isProcessingPhoto}>Cancelar</Button>
            <Button type="submit" isLoading={isSaving} disabled={isSaving || isProcessingPhoto}>Guardar ficha</Button>
          </div>
        </form>
      </BaseModal>

      {/* Modal Ficha Individual e Historial */}
      <BaseModal
        isOpen={Boolean(profileWorker)}
        onClose={() => setProfileWorker(null)}
        title={profileWorker ? `Ficha Individual — ${profileWorker.name}` : ''}
        maxWidthClass="max-w-3xl"
      >
        {profileWorker && profileStats && (() => {
          const schedCode = profileWorker.scheduleCode ?? workerShiftToScheduleCode(profileWorker.shift);
          const schedCfg = scheduleMetaByCode.get(schedCode);
          const workerAssignments = planning.assignments.filter(a => a.workerId === profileWorker.id);
          return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-gray-900">
              <div>
                <div className="font-mono text-xs text-slate-500">{profileWorker.rut}</div>
                <div className="text-lg font-black text-slate-800 dark:text-white">{profileWorker.name}</div>
                <div className="text-xs text-slate-500">
                  {profileWorker.jobTitle || 'Sin cargo'} · Jornada {SCHEDULE_LABELS[schedCode]} ({schedCfg?.startTime ?? '07:00'}–{schedCfg?.endTime ?? '15:00'}{schedCfg?.crossesMidnight ? ' +1 día' : ''}) · {profileWorker.rotatingShiftCode ? `Turno ${profileWorker.rotatingShiftCode}` : 'Sin turno rotativo'} · Ingreso {profileWorker.hireDate}
                </div>
              </div>
              <span
                className="px-3 py-1 rounded-full text-xs font-black border"
                style={getSectionBadgeStyle(getSectionColor(profileWorker.section, sectionItems))}
              >
                {profileWorker.section}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2 text-center">
              {(Object.keys(STATUS_CONFIG) as AttendanceStatus[]).map(st => (
                <div key={st} className="p-2 rounded-xl border border-slate-100 dark:border-gray-700">
                  <div className="text-lg font-black text-slate-800 dark:text-white">{profileStats.counts[st]}</div>
                  <div className="text-[10px] font-bold text-slate-500 leading-tight">{STATUS_CONFIG[st].label}</div>
                </div>
              ))}
            </div>

            {canEdit && (
              <div className="p-3.5 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/40 dark:bg-indigo-900/10 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase text-indigo-700 dark:text-indigo-300">
                    Asignación de Jornada / Turno / Excepción Individual con Vigencia
                  </h4>
                  <label className="flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                    <input type="checkbox" checked={assignIsException} onChange={e => setAssignIsException(e.target.checked)} />
                    Excepción autorizada
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                  <select aria-label="Sección asignada" value={assignSection} onChange={e => setAssignSection(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-bold">
                    {sections.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <select aria-label="Jornada asignada" value={assignSchedule} onChange={e => setAssignSchedule(e.target.value as WorkScheduleCode)} className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-bold">
                    <option value="MANANA">Jornada Mañana</option>
                    <option value="TARDE">Jornada Tarde</option>
                    <option value="NOCHE">Jornada Noche</option>
                  </select>
                  <select aria-label="Turno rotativo asignado" value={assignRotShift} onChange={e => setAssignRotShift(e.target.value as RotatingShiftCode | '')} className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-bold">
                    <option value="">Sin turno rotativo</option>
                    {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
                  </select>
                  <Input type="date" value={assignValidFrom} onChange={e => setAssignValidFrom(e.target.value)} aria-label="Vigencia desde" />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-500">Días laborales:</span>
                  {DAY_OF_WEEK_LABELS.map(d => {
                    const on = assignWorkDays.includes(d.num);
                    return (
                      <button
                        key={d.num}
                        type="button"
                        onClick={() => setAssignWorkDays(prev => (on ? prev.filter(x => x !== d.num) : [...prev, d.num]))}
                        className={`px-2 py-1 rounded font-bold ${on ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-gray-800 text-slate-500 border'}`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                  <Input type="date" value={assignValidTo} onChange={e => setAssignValidTo(e.target.value)} aria-label="Vigencia hasta" className="w-36" />
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  <Input
                    value={assignReason}
                    onChange={e => setAssignReason(e.target.value)}
                    placeholder="Motivo de asignación o excepción..."
                    className="flex-1"
                  />
                  <Button
                    size="sm"
                    isLoading={savingAssign}
                    disabled={savingAssign}
                    onClick={async () => {
                      if (savingAssign) return;
                      if (assignWorkDays.length === 0) {
                        showToast('Selecciona al menos un día laboral para la asignación.', 'error');
                        return;
                      }
                      if (!assignValidFrom) {
                        showToast('Indica fecha de inicio de vigencia.', 'error');
                        return;
                      }
                      if (assignValidTo && assignValidTo < assignValidFrom) {
                        showToast('La fecha de término debe ser igual o posterior a la fecha de inicio.', 'error');
                        return;
                      }
                      setSavingAssign(true);
                      try {
                        const restDays = [0, 1, 2, 3, 4, 5, 6].filter(d => !assignWorkDays.includes(d));
                        const created = await assignWorkerSchedule(profileWorker.id, {
                          sectionName: assignSection,
                          shiftCode: assignRotShift || null,
                          scheduleCode: assignSchedule,
                          workingDays: assignWorkDays,
                          restDays,
                          validFrom: assignValidFrom,
                          validTo: assignValidTo || null,
                          isException: assignIsException,
                          reason: assignReason.trim() || undefined,
                        });
                        if (created) {
                          showToast('Asignación laboral registrada con historial', 'success');
                          setProfileWorker(prev => prev ? ({
                            ...prev,
                            section: assignSection,
                            scheduleCode: assignSchedule,
                            shift: scheduleCodeToWorkerShift(assignSchedule),
                            rotatingShiftCode: assignRotShift || null,
                          }) : null);
                        } else {
                          showToast('No se pudo guardar la asignación.', 'error');
                        }
                      } finally {
                        setSavingAssign(false);
                      }
                    }}
                  >
                    Aplicar asignación
                  </Button>
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-black uppercase text-slate-500 mb-2">
                Historial de asignaciones de jornada y turno ({workerAssignments.length})
              </h4>
              {workerAssignments.length === 0 ? (
                <div className="text-xs text-slate-600 dark:text-slate-300">Usa la configuración vigente de su sección.</div>
              ) : (
                <div className="max-h-32 overflow-y-auto border border-slate-200/80 dark:border-gray-700 rounded-xl text-xs">
                  {workerAssignments.map(a => (
                    <div key={a.id} className="p-2 flex flex-wrap justify-between gap-2 border-b border-slate-200/60 dark:border-gray-700/60 last:border-b-0">
                      <div>
                        <span className="font-bold">{SCHEDULE_LABELS[a.scheduleCode]}</span>
                        {a.shiftCode && <span className="ml-1.5 font-black text-indigo-600">· Turno {a.shiftCode}</span>}
                        {a.isException && <Badge tone="warning" className="ml-1.5">Excepción</Badge>}
                        {a.reason && <span className="ml-2 text-slate-600 dark:text-slate-300">({a.reason})</span>}
                      </div>
                      <span className="font-mono text-slate-600 dark:text-slate-300">{a.validFrom}{a.validTo ? ` → ${a.validTo}` : ' → vigente'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-black uppercase text-slate-600 dark:text-slate-300 mb-2">
                Bitácora reciente de asistencia e historial de cambios
              </h4>
              {loadingProfileHistory ? (
                <div className="text-xs text-slate-600 dark:text-slate-300 py-4 text-center">Cargando historial desde base de datos...</div>
              ) : profileHistory.length > 0 ? (
                <div className="max-h-48 overflow-y-auto border border-slate-200/80 dark:border-gray-700 rounded-xl">
                  {profileHistory.map(h => {
                    const cls = classifyAttendanceRecord(
                      { status: h.newStatus ?? AttendanceStatus.PRESENT, typeCode: h.newTypeCode, comment: h.newComment },
                      catalog
                    );
                    const redactMedical = isViewer && cls.code === 'LIC';
                    return (
                      <div key={h.id} className="p-2.5 text-xs flex items-center justify-between gap-2 border-b border-slate-200/60 dark:border-gray-700/60 last:border-b-0">
                        <div>
                          <span className="font-mono font-bold mr-2">{h.dateKey}</span>
                          <span className="font-bold text-indigo-600 dark:text-indigo-300">{h.newTypeCode ?? h.newStatus ?? h.action}</span>
                          {!redactMedical && h.newComment && <span className="text-slate-600 dark:text-slate-300 ml-2">· {h.newComment}</span>}
                          {redactMedical && <span className="text-slate-600 dark:text-slate-300 italic ml-2">· Detalle médico reservado</span>}
                        </div>
                        <span className="text-[10px] text-slate-600 dark:text-slate-300">{h.changedBy ?? 'sistema'} · {h.source}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-slate-600 dark:text-slate-300 py-3 text-center">Sin eventos registrados en bitácora reciente.</div>
              )}
            </div>
          </div>
          );
        })()}
      </BaseModal>

      <BaseModal
        isOpen={deletionOpen}
        onClose={() => { if (!deletionBusy) setDeletionOpen(false); }}
        title="Eliminación controlada de trabajadores"
        maxWidthClass="max-w-4xl"
      >
        {deletionResult ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <Icon name="check" className="w-5 h-5 mt-0.5 shrink-0" />
              <div className="text-sm">
                <p className="font-black">Operación completada</p>
                <p className="mt-1">Lote <span className="font-mono">{deletionResult.batchId}</span> · {deletionResult.mode === 'PHYSICAL' ? 'Eliminación definitiva' : 'Desactivación con eliminación lógica'}.</p>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              {[
                ['Afectados', deletionResult.affected],
                ['Respaldos', deletionResult.backupRows],
                ['Historial anonimizado', deletionResult.historyAnonymized],
                ['Marcas de asistencia', deletionResult.dependencies.attendanceRecords],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-gray-700 p-3">
                  <div className="text-lg font-black text-slate-800 dark:text-white">{value}</div>
                  <div className="text-[11px] font-semibold text-slate-500">{label}</div>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              La operación quedó registrada en auditoría. Los lotes de importación y los históricos no se modificaron silenciosamente.
            </p>
            <div className="flex justify-end">
              <Button onClick={() => setDeletionOpen(false)}>Cerrar</Button>
            </div>
          </div>
        ) : deletionLoading ? (
          <div className="py-10 text-center text-sm text-slate-500">Analizando dependencias y preparando la vista previa…</div>
        ) : deletionPreview ? (
          <div className="space-y-4 text-sm">
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-amber-900 text-xs font-semibold">
              Revisa qué información será afectada. La eliminación definitiva no se puede deshacer desde la interfaz; la desactivación con eliminación lógica conserva el respaldo histórico.
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
              {[
                ['Trabajadores', deletionPreview.foundCount],
                ['Asistencias', deletionPreview.totals.attendanceRecords],
                ['Historial', deletionPreview.totals.attendanceHistory],
                ['Asignaciones', deletionPreview.totals.workerAssignments],
                ['Excepciones', deletionPreview.totals.scheduleExceptions],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 p-2">
                  <div className="font-black text-slate-800 dark:text-white">{value}</div>
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</div>
                </div>
              ))}
            </div>

            <div className="max-h-52 overflow-auto rounded-xl border border-slate-200 dark:border-gray-700">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-100 dark:bg-gray-900 text-left text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="p-2">Trabajador</th>
                    <th className="p-2">RUT</th>
                    <th className="p-2 text-center">Relaciones</th>
                    <th className="p-2">Sugerencia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-800">
                  {deletionPreview.workers.map(w => (
                    <tr key={w.id}>
                      <td className="p-2 font-bold text-slate-800 dark:text-white">{w.name}<div className="text-[10px] font-normal text-slate-500">{w.section} · {w.active ? 'Activo' : 'Inactivo'}</div></td>
                      <td className="p-2 font-mono">{w.rut}</td>
                      <td className="p-2 text-center">{w.totalRelations}</td>
                      <td className="p-2"><Badge tone={w.recommendedMode === 'PHYSICAL' ? 'info' : 'warning'}>{w.recommendedMode === 'PHYSICAL' ? 'Definitiva' : 'Lógica'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {deletionPreview.workers.some(w => w.warnings.length > 0) && (
              <ul className="list-disc pl-5 text-xs text-amber-800 space-y-0.5">
                {[...new Set(deletionPreview.workers.flatMap(w => w.warnings))].map(w => <li key={w}>{w}</li>)}
              </ul>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => { setDeletionMode('LOGICAL'); setDeletionConfirmation(''); }}
                className={`text-left rounded-2xl border p-3 transition ${deletionMode === 'LOGICAL' ? 'border-sky-500 bg-sky-50 dark:bg-sky-900/20' : 'border-slate-200 dark:border-gray-700'}`}
              >
                <div className="font-black text-slate-800 dark:text-white">Desactivar + eliminación lógica</div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">Oculta al trabajador de selectores y reportes operativos, conservando el historial y el respaldo.</p>
              </button>
              <button
                type="button"
                onClick={() => { setDeletionMode('PHYSICAL'); setDeletionConfirmation(''); }}
                className={`text-left rounded-2xl border p-3 transition ${deletionMode === 'PHYSICAL' ? 'border-red-500 bg-red-50 dark:bg-red-900/20' : 'border-slate-200 dark:border-gray-700'}`}
              >
                <div className="font-black text-red-700 dark:text-red-300">Eliminación física definitiva</div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">Elimina la ficha de la base de datos, previo respaldo, y aplica la política de historial elegida.</p>
              </button>
            </div>

            {deletionMode === 'PHYSICAL' && (
              <div className="flex flex-wrap gap-4 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <label className="flex items-center gap-2">
                  <input type="radio" checked={deletionHistoryPolicy === 'ANONYMIZE'} onChange={() => setDeletionHistoryPolicy('ANONYMIZE')} />
                  Anonimizar historial (recomendado)
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={deletionHistoryPolicy === 'PRESERVE'} onChange={() => setDeletionHistoryPolicy('PRESERVE')} />
                  Conservar historial íntegro
                </label>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Motivo de la operación
                <Input
                  value={deletionReason}
                  onChange={e => setDeletionReason(e.target.value)}
                  placeholder="Ej: retiro definitivo, duplicado, solicitud administrativa"
                  className="mt-1"
                />
              </label>
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Confirmación requerida: <span className="font-mono text-red-600">{deletionExpectedConfirmation}</span>
                <Input
                  value={deletionConfirmation}
                  onChange={e => setDeletionConfirmation(e.target.value)}
                  placeholder={deletionExpectedConfirmation}
                  className="mt-1 font-mono"
                />
              </label>
            </div>

            <label className="flex items-start gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <input type="checkbox" checked={deletionAck} onChange={e => setDeletionAck(e.target.checked)} className="mt-0.5" />
              Entiendo qué relaciones serán afectadas y que esta operación requiere autorización administrativa.
            </label>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDeletionOpen(false)} disabled={deletionBusy}>Cancelar</Button>
              <Button
                variant="danger"
                isLoading={deletionBusy}
                disabled={deletionConfirmation.trim().toUpperCase() !== deletionExpectedConfirmation || deletionReason.trim().length < 5 || !deletionAck}
                onClick={() => void runDeletion()}
              >
                {deletionMode === 'PHYSICAL' ? 'Eliminar definitivamente' : 'Desactivar y archivar lógicamente'}
              </Button>
            </div>
          </div>
        ) : null}
      </BaseModal>

      {pendingConfirm && (
        <ConfirmationModal
          isOpen={pendingConfirm.isOpen}
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          type={pendingConfirm.type}
          isLoading={isBulkBusy || isSaving}
          onCancel={() => { if (!isBulkBusy && !isSaving) setPendingConfirm(null); }}
          onConfirm={() => {
            void Promise.resolve(pendingConfirm.action()).finally(() => setPendingConfirm(null));
          }}
        />
      )}
    </div>
  );
};
