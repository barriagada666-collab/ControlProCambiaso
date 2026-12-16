import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Icon, Input, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG, STATUS_CONFIG } from '../../config/appConfig';
import { AttendanceStatus, UserRole, Worker } from '../../types/domain';
import { addDays, formatDateKey, isHoliday, isWeekend, parseDateKey, validateYearRange } from '../../utils/dateUtils';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { fileToCompressedDataUrl } from '../../utils/imageUtils';
import { useToast } from '../../hooks/useToast';
import { ImportsView } from '../imports/ImportsView';

type CrudTab = 'workers' | 'sections' | 'attendance' | 'unimported' | 'backup';

interface PendingConfirmation {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'danger' | 'warning' | 'info';
  action: () => void | Promise<void>;
}

const normalizeSearch = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const escapeCsv = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

const expandDates = (startKey: string, endKey: string, skipOffDays: boolean): string[] => {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end || startKey > endKey) return [];
  const keys: string[] = [];
  let cursor = start;
  for (let i = 0; i <= 366; i++) {
    const key = formatDateKey(cursor);
    if (!skipOffDays || (!isWeekend(cursor) && !isHoliday(key))) keys.push(key);
    if (key === endKey) break;
    cursor = addDays(cursor, 1);
  }
  return keys;
};

export const DataCrudView = () => {
  const {
    user,
    workers,
    sections,
    attendance,
    unimportedRows,
    addWorker,
    updateWorker,
    deleteWorker,
    bulkUpdateWorkers,
    toggleWorkerActive,
    addSection,
    renameSection,
    deleteSection,
    markAttendance,
    bulkMarkAttendance,
    bulkDeleteAttendance,
    loadAttendanceHistory,
    attendanceHistory,
    exportSystemBackup,
    restoreSystemBackup,
    loadDemoData,
  } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const isAdmin = user?.role === UserRole.ADMIN;
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const [tab, setTab] = useState<CrudTab>('workers');
  const [confirmState, setConfirmState] = useState<PendingConfirmation | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // --- Estado Tab Trabajadores ---
  const [wSearch, setWSearch] = useState('');
  const [wSection, setWSection] = useState('');
  const [wShift, setWShift] = useState<'ALL' | 'Mañana' | 'Tarde'>('ALL');
  const [wStatus, setWStatus] = useState<'all' | 'active' | 'archived'>('all');
  const [wPage, setWPage] = useState(1);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<Set<string>>(() => new Set());
  const [batchSection, setBatchSection] = useState('');
  const [batchShift, setBatchShift] = useState<'' | 'Mañana' | 'Tarde'>('');

  // Modal Crear/Editar Trabajador
  const [workerModalOpen, setWorkerModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<Partial<Worker>>({});
  const [workerErrors, setWorkerErrors] = useState<Record<string, string>>({});
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  // --- Estado Tab Secciones ---
  const [newSectionName, setNewSectionName] = useState('');
  const [renamingSection, setRenamingSection] = useState<{ current: string; draft: string } | null>(null);

  // --- Estado Tab Asistencia ---
  const [aFrom, setAFrom] = useState('');
  const [aTo, setATo] = useState('');
  const [aWorkerId, setAWorkerId] = useState('');
  const [aSection, setASection] = useState('');
  const [aStatus, setAStatus] = useState<'' | AttendanceStatus>('');
  const [aPage, setAPage] = useState(1);
  const [selectedAttendanceKeys, setSelectedAttendanceKeys] = useState<Set<string>>(() => new Set());

  // Modal Crear/Editar Asistencia
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attForm, setAttForm] = useState<{
    workerId: string;
    startDate: string;
    endDate: string;
    useRange: boolean;
    skipOffDays: boolean;
    status: AttendanceStatus;
    comment: string;
    isEdit: boolean;
  }>({
    workerId: '',
    startDate: formatDateKey(new Date()),
    endDate: formatDateKey(new Date()),
    useRange: false,
    skipOffDays: true,
    status: AttendanceStatus.PRESENT,
    comment: '',
    isEdit: false,
  });
  const [attError, setAttError] = useState<string | null>(null);

  // --- Cálculos Trabajadores ---
  const filteredWorkers = useMemo(() => {
    const term = normalizeSearch(wSearch);
    const rutTerm = wSearch.replace(/[^0-9kK]/g, '').toUpperCase();
    return workers.filter(w => {
      if (wStatus === 'active' && !w.active) return false;
      if (wStatus === 'archived' && w.active) return false;
      if (wSection && w.section !== wSection) return false;
      if (wShift !== 'ALL' && w.shift !== wShift) return false;
      if (!term) return true;
      return (
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        normalizeSearch(w.department ?? '').includes(term) ||
        normalizeSearch(w.jobTitle).includes(term) ||
        (rutTerm.length > 0 && cleanRut(w.rut).includes(rutTerm))
      );
    });
  }, [workers, wSearch, wSection, wShift, wStatus]);

  const wPageSize = APP_CONFIG.limits.workersPageSize;
  const wTotalPages = Math.max(1, Math.ceil(filteredWorkers.length / wPageSize));
  const wSafePage = Math.min(wPage, wTotalPages);
  const pagedWorkers = useMemo(
    () => filteredWorkers.slice((wSafePage - 1) * wPageSize, wSafePage * wPageSize),
    [filteredWorkers, wSafePage, wPageSize]
  );

  // --- Cálculos Secciones ---
  const sectionStats = useMemo(() => {
    return sections.map(name => {
      const assigned = workers.filter(w => w.section.toLowerCase() === name.toLowerCase());
      return {
        name,
        total: assigned.length,
        active: assigned.filter(w => w.active).length,
        archived: assigned.filter(w => !w.active).length,
      };
    });
  }, [sections, workers]);

  // --- Cálculos Asistencia ---
  const workersById = useMemo(() => new Map(workers.map(w => [w.id, w])), [workers]);

  const flatAttendance = useMemo(() => {
    const rows: {
      key: string;
      workerId: string;
      workerName: string;
      workerRut: string;
      section: string;
      dateKey: string;
      status: AttendanceStatus;
      comment: string;
      updatedBy: string;
    }[] = [];

    for (const [workerId, dates] of Object.entries(attendance)) {
      const worker = workersById.get(workerId);
      if (!worker) continue;
      if (aWorkerId && workerId !== aWorkerId) continue;
      if (aSection && worker.section !== aSection) continue;

      for (const [dateKey, rec] of Object.entries(dates)) {
        if (aFrom && dateKey < aFrom) continue;
        if (aTo && dateKey > aTo) continue;
        if (aStatus && rec.status !== aStatus) continue;
        rows.push({
          key: `${workerId}|${dateKey}`,
          workerId,
          workerName: worker.name,
          workerRut: worker.rut,
          section: worker.section,
          dateKey,
          status: rec.status,
          comment: rec.comment ?? '',
          updatedBy: rec.updatedBy ?? '—',
        });
      }
    }

    rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || a.workerName.localeCompare(b.workerName, 'es'));
    return rows;
  }, [attendance, workersById, aWorkerId, aSection, aFrom, aTo, aStatus]);

  const aPageSize = 30;
  const aTotalPages = Math.max(1, Math.ceil(flatAttendance.length / aPageSize));
  const aSafePage = Math.min(aPage, aTotalPages);
  const pagedAttendance = useMemo(
    () => flatAttendance.slice((aSafePage - 1) * aPageSize, aSafePage * aPageSize),
    [flatAttendance, aSafePage]
  );

  // --- Acciones Trabajadores ---
  const openWorkerForm = (worker?: Worker) => {
    setEditingWorker(worker ? { ...worker } : { shift: 'Mañana', section: sections[0] ?? '', hireDate: formatDateKey(new Date()) });
    setWorkerErrors({});
    setWorkerModalOpen(true);
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const errors: Record<string, string> = {};
    const name = (editingWorker.name ?? '').trim();
    const section = (editingWorker.section ?? '').trim();
    const rut = editingWorker.rut ?? '';
    const hireDateStr = (editingWorker.hireDate ?? '').trim();

    if (name.length < 4) errors.name = 'Mínimo 4 caracteres.';
    const rutErr = getRutError(rut);
    if (rutErr) errors.rut = rutErr;
    const clean = cleanRut(rut);
    if (!rutErr && workers.some(w => cleanRut(w.rut) === clean && w.id !== editingWorker.id)) errors.rut = 'RUT duplicado.';
    if (!section) errors.section = 'Obligatorio.';
    const hd = parseDateKey(hireDateStr);
    if (!hireDateStr || !hd) errors.hireDate = 'Fecha inválida.';
    else if (hireDateStr > formatDateKey(new Date())) errors.hireDate = 'No puede ser futura.';
    else if (!validateYearRange(hd)) errors.hireDate = 'Año entre 1900 y 2050.';

    if (Object.keys(errors).length > 0) {
      setWorkerErrors(errors);
      return;
    }

    setIsBusy(true);
    try {
      const payload: Worker = {
        id: editingWorker.id ?? '',
        name,
        rut: formatRut(rut),
        section,
        department: (editingWorker.department ?? '').trim().slice(0, 80),
        jobTitle: (editingWorker.jobTitle ?? '').trim().slice(0, 80),
        hireDate: hireDateStr,
        photo: editingWorker.photo,
        active: editingWorker.active ?? true,
        shift: editingWorker.shift === 'Tarde' ? 'Tarde' : 'Mañana',
      };
      const ok = payload.id
        ? await updateWorker(payload)
        : await addWorker({
            name: payload.name,
            rut: payload.rut,
            section: payload.section,
            department: payload.department,
            jobTitle: payload.jobTitle,
            hireDate: payload.hireDate,
            photo: payload.photo,
            shift: payload.shift,
          });
      if (!ok) {
        setWorkerErrors({ rut: 'No se pudo guardar en el servidor.' });
        return;
      }
      showToast(payload.id ? 'Trabajador actualizado' : 'Trabajador creado', 'success');
      setWorkerModalOpen(false);
    } finally {
      setIsBusy(false);
    }
  };

  const handleBatchWorkersAction = async (action: 'applyFields' | 'archive' | 'restore') => {
    if (selectedWorkerIds.size === 0 || isBusy) return;
    const patch: { section?: string; shift?: 'Mañana' | 'Tarde'; active?: boolean } = {};
    if (action === 'archive') patch.active = false;
    else if (action === 'restore') patch.active = true;
    else {
      if (batchSection) patch.section = batchSection;
      if (batchShift) patch.shift = batchShift;
    }
    if (Object.keys(patch).length === 0) {
      showToast('Elige una sección o turno para aplicar al lote.', 'error');
      return;
    }
    setIsBusy(true);
    try {
      const count = await bulkUpdateWorkers([...selectedWorkerIds], patch);
      if (count > 0) {
        showToast(`Se actualizaron ${count} trabajador(es)`, 'success');
        setSelectedWorkerIds(new Set());
        setBatchSection('');
        setBatchShift('');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Acciones Secciones ---
  const handleCreateSection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSectionName.trim();
    if (!trimmed || isBusy) return;
    setIsBusy(true);
    try {
      const ok = await addSection(trimmed);
      if (ok) {
        setNewSectionName('');
        showToast(`Sección "${trimmed}" creada`, 'success');
      } else {
        showToast('La sección ya existe o es inválida.', 'error');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmRenameSection = async () => {
    if (!renamingSection || isBusy) return;
    const nextName = renamingSection.draft.trim();
    if (!nextName) return;
    setIsBusy(true);
    try {
      const ok = await renameSection(renamingSection.current, nextName);
      if (ok) {
        showToast(`Sección renombrada a "${nextName}"`, 'success');
        setRenamingSection(null);
      } else {
        showToast('No se pudo renombrar la sección.', 'error');
      }
    } finally {
      setIsBusy(false);
    }
  };

  // --- Acciones Asistencia ---
  const openAttendanceForm = (existing?: (typeof flatAttendance)[number]) => {
    setAttError(null);
    if (existing) {
      setAttForm({
        workerId: existing.workerId,
        startDate: existing.dateKey,
        endDate: existing.dateKey,
        useRange: false,
        skipOffDays: true,
        status: existing.status,
        comment: existing.comment,
        isEdit: true,
      });
    } else {
      setAttForm({
        workerId: workers.find(w => w.active)?.id ?? workers[0]?.id ?? '',
        startDate: formatDateKey(new Date()),
        endDate: formatDateKey(new Date()),
        useRange: false,
        skipOffDays: true,
        status: AttendanceStatus.PRESENT,
        comment: '',
        isEdit: false,
      });
    }
    setAttModalOpen(true);
  };

  const handleSaveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    if (!attForm.workerId) { setAttError('Selecciona un trabajador.'); return; }
    if (!parseDateKey(attForm.startDate)) { setAttError('Fecha de inicio inválida.'); return; }
    if (attForm.useRange && (!parseDateKey(attForm.endDate) || attForm.endDate < attForm.startDate)) {
      setAttError('Fecha de término inválida.'); return;
    }
    if (STATUS_CONFIG[attForm.status].category === 'JUSTIFIED' && attForm.comment.trim().length < 5) {
      setAttError('Observación obligatoria (mínimo 5 caracteres) para Licencias, Vacaciones o Permisos.');
      return;
    }

    setIsBusy(true);
    try {
      if (attForm.useRange) {
        const days = expandDates(attForm.startDate, attForm.endDate, attForm.skipOffDays);
        if (!days.length) { setAttError('El rango no contiene días válidos.'); return; }
        const applied = await bulkMarkAttendance(
          days.map(dateKey => ({
            workerId: attForm.workerId,
            dateKey,
            status: attForm.status,
            comment: attForm.comment,
          }))
        );
        if (applied > 0) {
          showToast(`Se registraron ${applied} día(s)`, 'success');
          setAttModalOpen(false);
        }
      } else {
        const ok = await markAttendance(attForm.workerId, attForm.startDate, attForm.status, attForm.comment);
        if (ok) {
          showToast('Registro de asistencia guardado', 'success');
          setAttModalOpen(false);
        }
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportAttendanceCsv = () => {
    const header = 'Fecha,RUT,Trabajador,Sección,Estado,Observación,ActualizadoPor';
    const lines = flatAttendance.map(r => [
      r.dateKey,
      escapeCsv(r.workerRut),
      escapeCsv(r.workerName),
      escapeCsv(r.section),
      escapeCsv(STATUS_CONFIG[r.status]?.label ?? r.status),
      escapeCsv(r.comment),
      escapeCsv(r.updatedBy),
    ].join(','));
    const blob = new Blob([`\uFEFF${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CRUD_Asistencia_${formatDateKey(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!canEdit) {
    return (
      <Card className="p-10 text-center">
        <p className="text-slate-500 font-bold">Solo Administradores y Supervisores tienen acceso al menú CRUD de datos.</p>
      </Card>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10 animate-fadeIn">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

      {confirmState && (
        <ConfirmationModal
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          type={confirmState.type}
          onConfirm={() => void confirmState.action()}
          onCancel={() => setConfirmState(null)}
        />
      )}

      {/* Encabezado y Pestañas CRUD */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-gray-800 p-4 rounded-3xl border border-slate-100 dark:border-gray-700 shadow-xs">
        <div>
          <h2 className="text-xl font-black text-slate-800 dark:text-white">Centro CRUD de Datos</h2>
          <p className="text-xs text-slate-500 dark:text-gray-400">Administra trabajadores, secciones, registros de asistencia y pendientes de importación.</p>
        </div>

        <div className="flex flex-wrap p-1 bg-slate-100 dark:bg-gray-900/50 rounded-xl gap-1">
          <button
            onClick={() => setTab('workers')}
            className={`px-3 py-2 rounded-lg text-xs font-bold transition-all ${tab === 'workers' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Trabajadores ({workers.length})
          </button>
          <button
            onClick={() => setTab('sections')}
            className={`px-3 py-2 rounded-lg text-xs font-bold transition-all ${tab === 'sections' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Secciones ({sections.length})
          </button>
          <button
            onClick={() => setTab('attendance')}
            className={`px-3 py-2 rounded-lg text-xs font-bold transition-all ${tab === 'attendance' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Asistencias ({flatAttendance.length})
          </button>
          {isAdmin && (
            <button
              onClick={() => setTab('unimported')}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${tab === 'unimported' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
            >
              No importados
              {unimportedRows.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px]">{unimportedRows.length}</span>
              )}
            </button>
          )}
          <button
            onClick={() => { setTab('backup'); void loadAttendanceHistory({ limit: 100 }); }}
            className={`px-3 py-2 rounded-lg text-xs font-bold transition-all ${tab === 'backup' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Respaldo y Bitácora
          </button>
        </div>
      </div>

      {/* TAB 1: TRABAJADORES CRUD */}
      {tab === 'workers' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[200px]">
                <Input
                  icon={<Icon name="search" />}
                  placeholder="Buscar por nombre, RUT, sección o cargo…"
                  value={wSearch}
                  onChange={e => { setWSearch(e.target.value); setWPage(1); }}
                />
              </div>
              <select
                value={wSection}
                onChange={e => { setWSection(e.target.value); setWPage(1); }}
                className="px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Todas las secciones</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={wShift}
                onChange={e => { setWShift(e.target.value as 'ALL' | 'Mañana' | 'Tarde'); setWPage(1); }}
                className="px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="ALL">Todos los turnos</option>
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
              </select>
              <select
                value={wStatus}
                onChange={e => { setWStatus(e.target.value as 'all' | 'active' | 'archived'); setWPage(1); }}
                className="px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="all">Todos los estados</option>
                <option value="active">Solo Activos</option>
                <option value="archived">Solo Archivados</option>
              </select>
              {workers.length === 0 && (
                <Button
                  variant="secondary"
                  isLoading={isBusy}
                  onClick={async () => {
                    setIsBusy(true);
                    try {
                      const count = await loadDemoData();
                      showToast(`Se cargaron ${count} trabajadores de demostración`, 'success');
                    } finally {
                      setIsBusy(false);
                    }
                  }}
                >
                  Cargar demo
                </Button>
              )}
              <Button icon="plus" onClick={() => openWorkerForm()}>Nuevo trabajador</Button>
            </div>

            {selectedWorkerIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-gray-700">
                <Badge className="bg-indigo-100 text-indigo-700">{selectedWorkerIds.size} seleccionado(s)</Badge>
                <select
                  value={batchSection}
                  onChange={e => setBatchSection(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs"
                >
                  <option value="">Cambiar sección…</option>
                  {sections.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <select
                  value={batchShift}
                  onChange={e => setBatchShift(e.target.value as '' | 'Mañana' | 'Tarde')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs"
                >
                  <option value="">Cambiar turno…</option>
                  <option value="Mañana">Mañana</option>
                  <option value="Tarde">Tarde</option>
                </select>
                <Button size="sm" isLoading={isBusy} onClick={() => void handleBatchWorkersAction('applyFields')}>Aplicar cambios</Button>
                <Button size="sm" variant="secondary" isLoading={isBusy} onClick={() => void handleBatchWorkersAction('archive')}>Archivar lote</Button>
                <Button size="sm" variant="secondary" isLoading={isBusy} onClick={() => void handleBatchWorkersAction('restore')}>Restaurar lote</Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedWorkerIds(new Set())}>Limpiar</Button>
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-gray-900 uppercase font-bold text-slate-500">
                  <tr>
                    <th className="p-3 w-8">
                      <input
                        type="checkbox"
                        checked={pagedWorkers.length > 0 && pagedWorkers.every(w => selectedWorkerIds.has(w.id))}
                        onChange={e => {
                          if (e.target.checked) setSelectedWorkerIds(new Set(pagedWorkers.map(w => w.id)));
                          else setSelectedWorkerIds(new Set());
                        }}
                        aria-label="Seleccionar página actual"
                      />
                    </th>
                    <th className="p-3">Nombre</th>
                    <th className="p-3">RUT</th>
                    <th className="p-3">Sección</th>
                    <th className="p-3">Cargo</th>
                    <th className="p-3">Turno</th>
                    <th className="p-3">Ingreso</th>
                    <th className="p-3">Estado</th>
                    <th className="p-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {pagedWorkers.map(w => (
                    <tr key={w.id} className="hover:bg-slate-50/70 dark:hover:bg-gray-900/30">
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={selectedWorkerIds.has(w.id)}
                          onChange={() => {
                            setSelectedWorkerIds(prev => {
                              const next = new Set(prev);
                              if (next.has(w.id)) next.delete(w.id);
                              else next.add(w.id);
                              return next;
                            });
                          }}
                        />
                      </td>
                      <td className="p-3 font-bold text-slate-800 dark:text-white">{w.name}</td>
                      <td className="p-3 font-mono">{w.rut}</td>
                      <td className="p-3"><Badge>{w.section}</Badge></td>
                      <td className="p-3 text-slate-500">{w.jobTitle || '—'}</td>
                      <td className="p-3">{w.shift}</td>
                      <td className="p-3 font-mono">{w.hireDate}</td>
                      <td className="p-3">
                        <Badge className={w.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                          {w.active ? 'Activo' : 'Archivado'}
                        </Badge>
                      </td>
                      <td className="p-3 text-right space-x-2 whitespace-nowrap">
                        <button onClick={() => openWorkerForm(w)} className="font-bold text-indigo-600 hover:underline">Editar</button>
                        <button
                          onClick={() => void toggleWorkerActive(w.id).then(ok => ok && showToast(w.active ? 'Archivado' : 'Restaurado', 'success'))}
                          className="font-bold text-amber-600 hover:underline"
                        >
                          {w.active ? 'Archivar' : 'Restaurar'}
                        </button>
                        {isAdmin && (
                          <button
                            onClick={() => setConfirmState({
                              isOpen: true,
                              title: 'Eliminar trabajador definitivamente',
                              message: `¿Eliminar a ${w.name} (${w.rut}) y todo su historial de asistencia? Esta acción no se puede deshacer.`,
                              type: 'danger',
                              action: async () => {
                                const ok = await deleteWorker(w.id);
                                showToast(ok ? 'Trabajador eliminado' : 'No se pudo eliminar', ok ? 'success' : 'error');
                                setConfirmState(null);
                              },
                            })}
                            className="font-bold text-red-600 hover:underline"
                          >
                            Eliminar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {pagedWorkers.length === 0 && (
                    <tr><td colSpan={9} className="p-8 text-center text-slate-400">Sin trabajadores para mostrar.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {wTotalPages > 1 && (
              <div className="p-3 border-t border-slate-100 dark:border-gray-700 flex justify-between items-center text-xs">
                <span>Página {wSafePage} de {wTotalPages}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={wSafePage <= 1} onClick={() => setWPage(p => p - 1)}>Anterior</Button>
                  <Button size="sm" variant="secondary" disabled={wSafePage >= wTotalPages} onClick={() => setWPage(p => p + 1)}>Siguiente</Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: SECCIONES CRUD */}
      {tab === 'sections' && (
        <div className="space-y-4">
          <Card className="p-4">
            <form onSubmit={e => void handleCreateSection(e)} className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[220px]">
                <Input
                  label="Nueva sección"
                  placeholder="Ej: Control de Calidad"
                  value={newSectionName}
                  onChange={e => setNewSectionName(e.target.value)}
                  maxLength={80}
                />
              </div>
              <Button type="submit" icon="plus" isLoading={isBusy}>Crear sección</Button>
            </form>
          </Card>

          <Card className="overflow-hidden">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-gray-900 text-xs uppercase font-bold text-slate-500">
                <tr>
                  <th className="p-3">Nombre</th>
                  <th className="p-3">Activos</th>
                  <th className="p-3">Archivados</th>
                  <th className="p-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                {sectionStats.map(sec => (
                  <tr key={sec.name}>
                    <td className="p-3 font-bold text-slate-800 dark:text-white">
                      {renamingSection?.current === sec.name ? (
                        <div className="flex gap-2 items-center">
                          <input
                            autoFocus
                            value={renamingSection.draft}
                            onChange={e => setRenamingSection({ current: sec.name, draft: e.target.value })}
                            maxLength={80}
                            className="px-2.5 py-1 rounded-lg border border-indigo-400 bg-white dark:bg-gray-900 dark:text-white text-sm"
                          />
                          <Button size="sm" isLoading={isBusy} onClick={() => void handleConfirmRenameSection()}>Guardar</Button>
                          <Button size="sm" variant="ghost" onClick={() => setRenamingSection(null)}>Cancelar</Button>
                        </div>
                      ) : sec.name}
                    </td>
                    <td className="p-3">{sec.active}</td>
                    <td className="p-3">{sec.archived}</td>
                    <td className="p-3 text-right space-x-3">
                      <button
                        onClick={() => setRenamingSection({ current: sec.name, draft: sec.name })}
                        className="text-xs font-bold text-indigo-600 hover:underline"
                      >
                        Renombrar
                      </button>
                      {isAdmin && (
                        <button
                          disabled={sec.total > 0}
                          title={sec.total > 0 ? 'Tiene trabajadores asignados' : 'Eliminar sección'}
                          onClick={() => setConfirmState({
                            isOpen: true,
                            title: 'Eliminar sección',
                            message: `¿Eliminar la sección "${sec.name}"?`,
                            type: 'danger',
                            action: async () => {
                              const ok = await deleteSection(sec.name);
                              showToast(ok ? 'Sección eliminada' : 'No se pudo eliminar', ok ? 'success' : 'error');
                              setConfirmState(null);
                            },
                          })}
                          className={`text-xs font-bold ${sec.total > 0 ? 'text-slate-300 cursor-not-allowed' : 'text-red-600 hover:underline'}`}
                        >
                          Eliminar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* TAB 3: ASISTENCIA E INASISTENCIAS CRUD */}
      {tab === 'attendance' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                type="date"
                aria-label="Desde"
                value={aFrom}
                onChange={e => { setAFrom(e.target.value); setAPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              />
              <input
                type="date"
                aria-label="Hasta"
                value={aTo}
                onChange={e => { setATo(e.target.value); setAPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              />
              <select
                value={aWorkerId}
                onChange={e => { setAWorkerId(e.target.value); setAPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Todos los trabajadores</option>
                {workers.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <select
                value={aSection}
                onChange={e => { setASection(e.target.value); setAPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Todas las secciones</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={aStatus}
                onChange={e => { setAStatus(e.target.value as '' | AttendanceStatus); setAPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Todos los estados</option>
                {Object.values(AttendanceStatus).map(st => (
                  <option key={st} value={st}>{STATUS_CONFIG[st].label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-slate-100 dark:border-gray-700">
              <div className="flex gap-2 items-center">
                {selectedAttendanceKeys.size > 0 && (
                  <Button
                    size="sm"
                    variant="danger"
                    isLoading={isBusy}
                    onClick={() => setConfirmState({
                      isOpen: true,
                      title: 'Eliminar registros seleccionados',
                      message: `¿Borrar ${selectedAttendanceKeys.size} registro(s) de asistencia?`,
                      type: 'danger',
                      action: async () => {
                        const items = [...selectedAttendanceKeys].map(k => {
                          const [workerId, dateKey] = k.split('|');
                          return { workerId, dateKey };
                        });
                        const deleted = await bulkDeleteAttendance(items);
                        showToast(`Se eliminaron ${deleted} registro(s)`, 'success');
                        setSelectedAttendanceKeys(new Set());
                        setConfirmState(null);
                      },
                    })}
                  >
                    Eliminar {selectedAttendanceKeys.size} seleccionados
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={handleExportAttendanceCsv} icon="upload">Exportar CSV</Button>
                <Button size="sm" icon="plus" onClick={() => openAttendanceForm()}>Nuevo registro / rango</Button>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-gray-900 uppercase font-bold text-slate-500">
                  <tr>
                    <th className="p-3 w-8">
                      <input
                        type="checkbox"
                        checked={pagedAttendance.length > 0 && pagedAttendance.every(r => selectedAttendanceKeys.has(r.key))}
                        onChange={e => {
                          if (e.target.checked) setSelectedAttendanceKeys(new Set(pagedAttendance.map(r => r.key)));
                          else setSelectedAttendanceKeys(new Set());
                        }}
                      />
                    </th>
                    <th className="p-3">Fecha</th>
                    <th className="p-3">Trabajador</th>
                    <th className="p-3">Sección</th>
                    <th className="p-3">Estado</th>
                    <th className="p-3">Observación</th>
                    <th className="p-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {pagedAttendance.map(r => {
                    const conf = STATUS_CONFIG[r.status];
                    return (
                      <tr key={r.key} className="hover:bg-slate-50/70 dark:hover:bg-gray-900/30">
                        <td className="p-3">
                          <input
                            type="checkbox"
                            checked={selectedAttendanceKeys.has(r.key)}
                            onChange={() => {
                              setSelectedAttendanceKeys(prev => {
                                const next = new Set(prev);
                                if (next.has(r.key)) next.delete(r.key);
                                else next.add(r.key);
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td className="p-3 font-mono font-bold">{r.dateKey}</td>
                        <td className="p-3">
                          <div className="font-bold text-slate-800 dark:text-white">{r.workerName}</div>
                          <div className="text-[11px] font-mono text-slate-400">{r.workerRut}</div>
                        </td>
                        <td className="p-3"><Badge>{r.section}</Badge></td>
                        <td className="p-3"><Badge className={`${conf.style.bg} ${conf.style.text}`}>{conf.label}</Badge></td>
                        <td className="p-3 max-w-[240px] truncate text-slate-600 dark:text-gray-300">{r.comment || '—'}</td>
                        <td className="p-3 text-right space-x-2 whitespace-nowrap">
                          <button onClick={() => openAttendanceForm(r)} className="font-bold text-indigo-600 hover:underline">Editar</button>
                          <button
                            onClick={() => setConfirmState({
                              isOpen: true,
                              title: 'Eliminar registro',
                              message: `¿Borrar la marca del ${r.dateKey} para ${r.workerName}?`,
                              type: 'danger',
                              action: async () => {
                                const ok = await markAttendance(r.workerId, r.dateKey, null);
                                showToast(ok ? 'Registro eliminado' : 'No se pudo eliminar', ok ? 'success' : 'error');
                                setConfirmState(null);
                              },
                            })}
                            className="font-bold text-red-600 hover:underline"
                          >
                            Eliminar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {pagedAttendance.length === 0 && (
                    <tr><td colSpan={7} className="p-8 text-center text-slate-400">Sin registros para los filtros seleccionados.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {aTotalPages > 1 && (
              <div className="p-3 border-t border-slate-100 dark:border-gray-700 flex justify-between items-center text-xs">
                <span>Página {aSafePage} de {aTotalPages}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={aSafePage <= 1} onClick={() => setAPage(p => p - 1)}>Anterior</Button>
                  <Button size="sm" variant="secondary" disabled={aSafePage >= aTotalPages} onClick={() => setAPage(p => p + 1)}>Siguiente</Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 4: NO IMPORTADOS */}
      {tab === 'unimported' && isAdmin && <ImportsView />}

      {/* TAB 5: RESPALDO Y BITÁCORA DE AUDITORÍA */}
      {tab === 'backup' && (
        <div className="space-y-4">
          {isAdmin && (
            <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-bold dark:text-white">Copia de seguridad y recuperación (JSON)</h3>
                <p className="text-xs text-slate-500">
                  Exporta e importa de forma transaccional secciones, catálogo de novedades, trabajadores y asistencias sin exponer credenciales.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  icon="download"
                  onClick={async () => {
                    const data = await exportSystemBackup();
                    if (!data) { showToast('No se pudo exportar el respaldo.', 'error'); return; }
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `Respaldo_ControlPro_${formatDateKey(new Date())}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    showToast('Respaldo descargado correctamente.', 'success');
                  }}
                >
                  Descargar respaldo JSON
                </Button>
                <label className="cursor-pointer">
                  <input
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={async e => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        const text = await file.text();
                        const parsed = JSON.parse(text) as unknown;
                        setConfirmState({
                          isOpen: true,
                          title: 'Restaurar respaldo del sistema',
                          message: `¿Confirmas restaurar datos desde "${file.name}" en una transacción segura?`,
                          type: 'warning',
                          action: async () => {
                            const outcome = await restoreSystemBackup(parsed);
                            if (outcome) {
                              showToast(`Restaurados: ${outcome.restoredWorkers} trab. y ${outcome.restoredAttendance} marcas`, 'success');
                            } else {
                              showToast('No se pudo restaurar el respaldo.', 'error');
                            }
                            setConfirmState(null);
                          },
                        });
                      } catch {
                        showToast('Archivo JSON inválido.', 'error');
                      }
                    }}
                  />
                  <span className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold bg-white text-slate-700 border-2 border-slate-200 hover:border-indigo-500 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700">
                    Restaurar desde JSON
                  </span>
                </label>
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="p-4 border-b border-slate-100 dark:border-gray-700 flex items-center justify-between">
              <h3 className="font-bold dark:text-white">Trazabilidad de cambios recientes ({attendanceHistory.length})</h3>
              <Button size="sm" variant="secondary" icon="refresh" onClick={() => void loadAttendanceHistory({ limit: 100 })}>Actualizar</Button>
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-gray-900 uppercase font-bold text-slate-500 sticky top-0 z-10">
                  <tr>
                    <th className="p-3">Fecha / Hora</th>
                    <th className="p-3">Usuario</th>
                    <th className="p-3">Acción / Origen</th>
                    <th className="p-3">Trabajador</th>
                    <th className="p-3">Día</th>
                    <th className="p-3">Cambio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {attendanceHistory.map(h => (
                    <tr key={h.id}>
                      <td className="p-2.5 text-slate-500 whitespace-nowrap">{new Date(h.changedAt).toLocaleString('es-CL')}</td>
                      <td className="p-2.5 font-bold dark:text-gray-200">{h.changedBy ?? 'sistema'}</td>
                      <td className="p-2.5"><Badge className="bg-indigo-100 text-indigo-700">{h.action} · {h.source}</Badge></td>
                      <td className="p-2.5 dark:text-white">{h.workerName} <span className="text-slate-400 font-mono">({h.workerRut})</span></td>
                      <td className="p-2.5 font-mono">{h.dateKey}</td>
                      <td className="p-2.5 text-slate-600 dark:text-gray-300">
                        {h.previousTypeCode || h.previousStatus ? `${h.previousTypeCode ?? h.previousStatus} → ` : ''}
                        <strong>{h.newTypeCode ?? h.newStatus ?? 'ELIMINADO'}</strong>
                        {h.newReason ? ` (${h.newReason})` : ''}
                      </td>
                    </tr>
                  ))}
                  {attendanceHistory.length === 0 && (
                    <tr><td colSpan={6} className="p-8 text-center text-slate-400">Sin movimientos registrados aún.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* MODAL TRABAJADOR */}
      <BaseModal
        isOpen={workerModalOpen}
        onClose={() => setWorkerModalOpen(false)}
        title={editingWorker.id ? `Editar: ${editingWorker.name ?? ''}` : 'Nuevo trabajador'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setWorkerModalOpen(false)} disabled={isBusy}>Cancelar</Button>
            <Button type="submit" form="crud-worker-form" icon="check" isLoading={isBusy}>Guardar</Button>
          </>
        }
      >
        <form id="crud-worker-form" onSubmit={e => void handleSaveWorker(e)} className="space-y-4" noValidate>
          <div className="flex flex-col items-center gap-2">
            <label className="w-20 h-20 rounded-full bg-slate-50 dark:bg-gray-900 border-2 border-dashed border-slate-300 flex items-center justify-center cursor-pointer overflow-hidden relative">
              {editingWorker.photo
                ? <img src={editingWorker.photo} alt="Foto" className="w-full h-full object-cover" />
                : <Icon name="camera" className="text-slate-300" />}
              {isProcessingPhoto && <span className="absolute inset-0 bg-white/70" />}
              <input
                type="file"
                className="hidden"
                accept="image/png,image/jpeg,image/webp"
                onChange={async e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setIsProcessingPhoto(true);
                  try {
                    const photo = await fileToCompressedDataUrl(file);
                    setEditingWorker(prev => ({ ...prev, photo }));
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Imagen inválida', 'error');
                  } finally {
                    setIsProcessingPhoto(false);
                  }
                }}
              />
            </label>
            {editingWorker.photo && (
              <button type="button" onClick={() => setEditingWorker(prev => ({ ...prev, photo: undefined }))} className="text-xs font-bold text-red-500">
                Quitar foto
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nombre"
              value={editingWorker.name ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, name: e.target.value }))}
              error={workerErrors.name}
            />
            <Input
              label="RUT"
              value={editingWorker.rut ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, rut: e.target.value }))}
              error={workerErrors.rut}
            />
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Sección</label>
              <select
                value={editingWorker.section ?? ''}
                onChange={e => setEditingWorker(prev => ({ ...prev, section: e.target.value }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Seleccione…</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              {workerErrors.section && <p className="text-xs text-red-500 font-bold mt-1">{workerErrors.section}</p>}
            </div>
            <Input
              label="Cargo"
              value={editingWorker.jobTitle ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, jobTitle: e.target.value }))}
            />
            <Input
              label="Departamento / Área (opcional)"
              value={editingWorker.department ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, department: e.target.value }))}
              placeholder="Ej. Producción Planta 1"
            />
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Turno</label>
              <select
                value={editingWorker.shift ?? 'Mañana'}
                onChange={e => setEditingWorker(prev => ({ ...prev, shift: e.target.value === 'Tarde' ? 'Tarde' : 'Mañana' }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Fecha contrato</label>
              <input
                type="date"
                value={editingWorker.hireDate ?? ''}
                onChange={e => setEditingWorker(prev => ({ ...prev, hireDate: e.target.value }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              />
              {workerErrors.hireDate && <p className="text-xs text-red-500 font-bold mt-1">{workerErrors.hireDate}</p>}
            </div>
          </div>
        </form>
      </BaseModal>

      {/* MODAL ASISTENCIA */}
      <BaseModal
        isOpen={attModalOpen}
        onClose={() => setAttModalOpen(false)}
        title={attForm.isEdit ? 'Editar asistencia' : 'Nuevo registro de asistencia'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAttModalOpen(false)} disabled={isBusy}>Cancelar</Button>
            <Button type="submit" form="crud-att-form" icon="check" isLoading={isBusy}>Guardar</Button>
          </>
        }
      >
        <form id="crud-att-form" onSubmit={e => void handleSaveAttendance(e)} className="space-y-4">
          {attError && <div className="p-3 bg-red-50 text-red-600 text-xs font-bold rounded-xl border border-red-200">{attError}</div>}

          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Trabajador</label>
            <select
              disabled={attForm.isEdit}
              value={attForm.workerId}
              onChange={e => setAttForm(prev => ({ ...prev, workerId: e.target.value }))}
              className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
            >
              <option value="">Seleccione…</option>
              {workers.map(w => <option key={w.id} value={w.id}>{w.name} ({w.rut})</option>)}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Fecha {attForm.useRange ? 'desde' : ''}</label>
              <input
                disabled={attForm.isEdit}
                type="date"
                value={attForm.startDate}
                onChange={e => setAttForm(prev => ({ ...prev, startDate: e.target.value }))}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              />
            </div>

            {attForm.useRange && (
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Fecha hasta</label>
                <input
                  type="date"
                  min={attForm.startDate}
                  value={attForm.endDate}
                  onChange={e => setAttForm(prev => ({ ...prev, endDate: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
                />
              </div>
            )}
          </div>

          {!attForm.isEdit && (
            <div className="flex flex-wrap gap-4 text-xs font-semibold text-slate-600 dark:text-gray-300">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={attForm.useRange}
                  onChange={e => setAttForm(prev => ({ ...prev, useRange: e.target.checked, endDate: prev.startDate }))}
                />
                Aplicar a rango de fechas
              </label>
              {attForm.useRange && (
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attForm.skipOffDays}
                    onChange={e => setAttForm(prev => ({ ...prev, skipOffDays: e.target.checked }))}
                  />
                  Omitir fines de semana y feriados
                </label>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Estado</label>
            <select
              value={attForm.status}
              onChange={e => setAttForm(prev => ({ ...prev, status: e.target.value as AttendanceStatus }))}
              className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
            >
              {Object.values(AttendanceStatus).map(st => (
                <option key={st} value={st}>{STATUS_CONFIG[st].label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Observación</label>
            <textarea
              maxLength={APP_CONFIG.limits.maxCommentLength}
              value={attForm.comment}
              onChange={e => setAttForm(prev => ({ ...prev, comment: e.target.value }))}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm h-20 resize-none"
            />
          </div>
        </form>
      </BaseModal>
    </div>
  );
};
