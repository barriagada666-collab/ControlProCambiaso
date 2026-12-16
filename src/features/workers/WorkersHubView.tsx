import React, { useMemo, useState } from 'react';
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
import { AttendanceHistoryEntry, AttendanceStatus, UserRole, Worker } from '../../types/domain';
import { formatDateKey, parseDateKey, validateYearRange } from '../../utils/dateUtils';
import { fileToCompressedDataUrl } from '../../utils/imageUtils';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';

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
    workers,
    attendance,
    sections,
    sectionItems,
    addWorker,
    updateWorker,
    deleteWorker,
    bulkUpdateWorkers,
    toggleWorkerActive,
    loadAttendanceHistory,
  } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;
  const isAdmin = user?.role === UserRole.ADMIN;

  const [tab, setTab] = useState<WorkersTab>('directory');
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [shiftFilter, setShiftFilter] = useState<'ALL' | 'Mañana' | 'Tarde'>('ALL');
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

  // Acciones Masivas
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchSection, setBatchSection] = useState('');
  const [batchShift, setBatchShift] = useState<'' | 'Mañana' | 'Tarde'>('');
  const [isBulkBusy, setIsBulkBusy] = useState(false);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  const filteredWorkers = useMemo(() => {
    const term = normalizeSearch(search);
    const rutTerm = search.replace(/[^0-9kK]/g, '').toUpperCase();
    return workers.filter(w => {
      if (statusFilter === 'active' && !w.active) return false;
      if (statusFilter === 'archived' && w.active) return false;
      if (sectionFilter && w.section.toLowerCase() !== sectionFilter.toLowerCase()) return false;
      if (shiftFilter !== 'ALL' && w.shift !== shiftFilter) return false;
      if (!term) return true;
      return (
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        normalizeSearch(w.jobTitle).includes(term) ||
        (rutTerm.length > 0 && cleanRut(w.rut).includes(rutTerm))
      );
    });
  }, [workers, statusFilter, sectionFilter, shiftFilter, search]);

  const pageSize = APP_CONFIG.limits.workersPageSize;
  const totalPages = Math.max(1, Math.ceil(filteredWorkers.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedWorkers = useMemo(
    () => filteredWorkers.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredWorkers, safePage, pageSize]
  );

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
      section: sections[0] ?? 'Extrusión',
      hireDate: formatDateKey(new Date()),
    });
    setFormErrors({});
    setFormModalOpen(true);
  };

  const openEditModal = (worker: Worker) => {
    setEditingWorker({ ...worker });
    setFormErrors({});
    setFormModalOpen(true);
  };

  const openProfile = async (worker: Worker) => {
    setProfileWorker(worker);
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
      const payload: Omit<Worker, 'id' | 'active'> = {
        rut: formattedRut,
        name,
        section,
        department: editingWorker.department?.trim() ?? '',
        jobTitle,
        hireDate,
        photo: editingWorker.photo,
        shift: editingWorker.shift === 'Tarde' ? 'Tarde' : 'Mañana',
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

  const runBulkPatch = async (patch: { section?: string; shift?: 'Mañana' | 'Tarde'; active?: boolean }, label: string) => {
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
    };
    records.forEach(r => {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
    });
    return { total: records.length, counts, recent: records.sort((a, b) => b.dateKey.localeCompare(a.dateKey)).slice(0, 12) };
  }, [profileWorker, attendance]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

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
              <div className="md:col-span-2">
                <select
                  aria-label="Filtrar por turno"
                  value={shiftFilter}
                  onChange={e => { setShiftFilter(e.target.value as 'ALL' | 'Mañana' | 'Tarde'); setPage(1); }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value="ALL">Turno: Todos</option>
                  <option value="Mañana">Turno Mañana</option>
                  <option value="Tarde">Turno Tarde</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Filtrar por vigencia"
                  value={statusFilter}
                  onChange={e => { setStatusFilter(e.target.value as 'active' | 'archived' | 'all'); setPage(1); }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value="active">Activos ({workers.filter(w => w.active).length})</option>
                  <option value="archived">Archivados ({workers.filter(w => !w.active).length})</option>
                  <option value="all">Todos ({workers.length})</option>
                </select>
              </div>
              {tab === 'directory' && (
                <div className="md:col-span-1 flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    title="Vista tarjetas"
                    className={`p-2 rounded-lg border ${viewMode === 'grid' ? 'bg-indigo-50 border-indigo-300 text-indigo-600' : 'border-slate-200 text-slate-400'}`}
                  >
                    <Icon name="grid" className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    title="Vista tabla"
                    className={`p-2 rounded-lg border ${viewMode === 'list' ? 'bg-indigo-50 border-indigo-300 text-indigo-600' : 'border-slate-200 text-slate-400'}`}
                  >
                    <Icon name="list" className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </Card>

          {tab === 'bulk' && canEdit && (
            <Card className="p-4 border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-900/10">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm font-bold text-slate-700 dark:text-gray-200">
                  Seleccionados en página/filtro: <span className="text-indigo-600 font-black">{selectedIds.size}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedIds(new Set(pagedWorkers.map(w => w.id)))}
                  >
                    Seleccionar página
                  </Button>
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
                    onClick={() => runBulkPatch({ section: batchSection }, `Sección cambiada a ${batchSection}`)}
                  >
                    Aplicar Sección
                  </Button>
                  <select
                    aria-label="Nuevo turno masivo"
                    value={batchShift}
                    onChange={e => setBatchShift(e.target.value as '' | 'Mañana' | 'Tarde')}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                  >
                    <option value="">Cambiar turno...</option>
                    <option value="Mañana">Mañana</option>
                    <option value="Tarde">Tarde</option>
                  </select>
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={!batchShift || selectedIds.size === 0 || isBulkBusy}
                    onClick={() => batchShift && runBulkPatch({ shift: batchShift }, `Turno cambiado a ${batchShift}`)}
                  >
                    Aplicar Turno
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={selectedIds.size === 0 || isBulkBusy}
                    onClick={() =>
                      setPendingConfirm({
                        isOpen: true,
                        title: 'Archivar trabajadores seleccionados',
                        message: `¿Archivar ${selectedIds.size} trabajador(es)? Conservarán su historial de asistencia intacto.`,
                        type: 'warning',
                        action: () => runBulkPatch({ active: false }, 'Trabajadores archivados'),
                      })
                    }
                  >
                    Archivar lote
                  </Button>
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
                return (
                  <Card
                    key={w.id}
                    className={`p-4 hover:shadow-md transition-shadow border-l-4 ${!w.active ? 'opacity-70' : ''}`}
                    style={{ borderLeftColor: secColor }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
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
                          <p className="text-xs font-mono text-slate-500">{w.rut}</p>
                        </div>
                      </div>
                      <Badge color={w.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                        {w.active ? 'Activo' : 'Archivado'}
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
                      <span className="text-slate-400">Turno {w.shift}</span>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-gray-700 flex items-center justify-between gap-2">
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
                            aria-label={`${w.active ? 'Archivar' : 'Restaurar'} ${w.name}`}
                            onClick={() =>
                              setPendingConfirm({
                                isOpen: true,
                                title: w.active ? 'Archivar trabajador' : 'Reactivar trabajador',
                                message: `¿Confirmas ${w.active ? 'archivar' : 'reactivar'} a ${w.name}?`,
                                type: w.active ? 'warning' : 'info',
                                action: async () => {
                                  const ok = await toggleWorkerActive(w.id);
                                  showToast(ok ? 'Estado actualizado' : 'No se pudo actualizar', ok ? 'success' : 'error');
                                },
                              })
                            }
                          >
                            <Icon name="archive" className="w-4 h-4" />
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
                  <thead className="bg-slate-50 dark:bg-gray-700/50 text-xs uppercase text-slate-500">
                    <tr>
                      {tab === 'bulk' && <th className="p-3 w-10">Sel.</th>}
                      <th className="p-3">Trabajador</th>
                      <th className="p-3">RUT</th>
                      <th className="p-3">Sección</th>
                      <th className="p-3">Cargo</th>
                      <th className="p-3">Turno</th>
                      <th className="p-3">Estado</th>
                      <th className="p-3 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                    {pagedWorkers.map(w => {
                      const secColor = getSectionColor(w.section, sectionItems);
                      return (
                        <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-gray-700/30">
                          {tab === 'bulk' && (
                            <td className="p-3">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(w.id)}
                                onChange={() => toggleSelect(w.id)}
                                aria-label={`Seleccionar ${w.name}`}
                              />
                            </td>
                          )}
                          <td className="p-3 font-bold text-slate-800 dark:text-white">{w.name}</td>
                          <td className="p-3 font-mono text-xs text-slate-500">{w.rut}</td>
                          <td className="p-3">
                            <span
                              className="px-2.5 py-0.5 rounded-full text-xs font-bold border"
                              style={getSectionBadgeStyle(secColor)}
                            >
                              {w.section}
                            </span>
                          </td>
                          <td className="p-3 text-slate-600 dark:text-gray-300">{w.jobTitle || '—'}</td>
                          <td className="p-3 text-xs">{w.shift}</td>
                          <td className="p-3">
                            <Badge color={w.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                              {w.active ? 'Activo' : 'Archivado'}
                            </Badge>
                          </td>
                          <td className="p-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button size="sm" variant="ghost" onClick={() => void openProfile(w)}>
                                Ficha
                              </Button>
                              {canEdit && (
                                <Button size="sm" variant="ghost" onClick={() => openEditModal(w)}>
                                  Editar
                                </Button>
                              )}
                              {isAdmin && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() =>
                                    setPendingConfirm({
                                      isOpen: true,
                                      title: 'Eliminar trabajador permanentemente',
                                      message: `¿Eliminar a ${w.name} y sus marcas asociadas? Esta acción es irreversible.`,
                                      type: 'danger',
                                      action: async () => {
                                        const ok = await deleteWorker(w.id);
                                        showToast(ok ? 'Trabajador eliminado' : 'Error eliminando trabajador', ok ? 'success' : 'error');
                                      },
                                    })
                                  }
                                >
                                  Eliminar
                                </Button>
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
                  <div className="text-[11px] text-slate-500">Archivados</div>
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
        onClose={() => setFormModalOpen(false)}
        title={editingWorker.id ? `Editar ficha: ${editingWorker.name}` : 'Registrar nuevo trabajador'}
      >
        <form onSubmit={handleSaveWorker} className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-gray-700 overflow-hidden flex items-center justify-center border">
              {editingWorker.photo ? (
                <img src={editingWorker.photo} alt="Foto" className="w-full h-full object-cover" />
              ) : (
                <Icon name="camera" className="w-6 h-6 text-slate-400" />
              )}
            </div>
            <div>
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-gray-700 text-xs font-bold cursor-pointer">
                <Icon name="camera" className="w-4 h-4" />
                {isProcessingPhoto ? 'Procesando...' : 'Subir foto opcional'}
                <input type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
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
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">Sección</label>
              <select
                value={editingWorker.section ?? ''}
                onChange={e => setEditingWorker(prev => ({ ...prev, section: e.target.value }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
              >
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              {formErrors.section && <p className="text-xs text-red-500 font-bold mt-1">{formErrors.section}</p>}
            </div>
            <Input
              label="Departamento / Área"
              value={editingWorker.department ?? ''}
              onChange={e => setEditingWorker(prev => ({ ...prev, department: e.target.value }))}
              placeholder="Ej: Planta Sellado"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">Turno</label>
              <select
                value={editingWorker.shift ?? 'Mañana'}
                onChange={e => setEditingWorker(prev => ({ ...prev, shift: e.target.value as 'Mañana' | 'Tarde' }))}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
              >
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-gray-700">
            <Button variant="ghost" onClick={() => setFormModalOpen(false)}>Cancelar</Button>
            <Button type="submit" isLoading={isSaving}>Guardar ficha</Button>
          </div>
        </form>
      </BaseModal>

      {/* Modal Ficha Individual e Historial */}
      <BaseModal
        isOpen={Boolean(profileWorker)}
        onClose={() => setProfileWorker(null)}
        title={profileWorker ? `Ficha Individual — ${profileWorker.name}` : ''}
      >
        {profileWorker && profileStats && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-gray-900">
              <div>
                <div className="font-mono text-xs text-slate-500">{profileWorker.rut}</div>
                <div className="text-lg font-black text-slate-800 dark:text-white">{profileWorker.name}</div>
                <div className="text-xs text-slate-500">{profileWorker.jobTitle} · Turno {profileWorker.shift} · Ingreso {profileWorker.hireDate}</div>
              </div>
              <span
                className="px-3 py-1 rounded-full text-xs font-black border"
                style={getSectionBadgeStyle(getSectionColor(profileWorker.section, sectionItems))}
              >
                {profileWorker.section}
              </span>
            </div>

            <div className="grid grid-cols-3 md:grid-cols-6 gap-2 text-center">
              {(Object.keys(STATUS_CONFIG) as AttendanceStatus[]).map(st => (
                <div key={st} className="p-2 rounded-xl border border-slate-100 dark:border-gray-700">
                  <div className="text-lg font-black text-slate-800 dark:text-white">{profileStats.counts[st]}</div>
                  <div className="text-[10px] font-bold text-slate-500">{STATUS_CONFIG[st].label}</div>
                </div>
              ))}
            </div>

            <div>
              <h4 className="text-xs font-black uppercase text-slate-500 mb-2">
                Bitácora reciente de asistencia e historial de cambios
              </h4>
              {loadingProfileHistory ? (
                <div className="text-xs text-slate-400 py-4 text-center">Cargando historial desde base de datos...</div>
              ) : profileHistory.length > 0 ? (
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-gray-700 border border-slate-100 dark:border-gray-700 rounded-xl">
                  {profileHistory.map(h => (
                    <div key={h.id} className="p-2.5 text-xs flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold mr-2">{h.dateKey}</span>
                        <span className="font-bold text-indigo-600">{h.newStatus ?? h.action}</span>
                        {h.newComment && <span className="text-slate-500 ml-2">· {h.newComment}</span>}
                      </div>
                      <span className="text-[10px] text-slate-400">{h.changedBy ?? 'sistema'} · {h.source}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-400 py-3 text-center">Sin eventos registrados en bitácora reciente.</div>
              )}
            </div>
          </div>
        )}
      </BaseModal>

      {pendingConfirm && (
        <ConfirmationModal
          isOpen={pendingConfirm.isOpen}
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          type={pendingConfirm.type}
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => {
            void pendingConfirm.action();
            setPendingConfirm(null);
          }}
        />
      )}
    </div>
  );
};
