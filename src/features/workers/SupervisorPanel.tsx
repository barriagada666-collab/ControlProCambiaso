import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Icon, Input, Toast } from '../../components/common/UiComponents';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { formatDateKey, parseDateKey, validateYearRange } from '../../utils/dateUtils';
import { APP_CONFIG } from '../../config/appConfig';
import { Worker, UserRole } from '../../types/domain';
import { ImportsView } from '../imports/ImportsView';
import { useToast } from '../../hooks/useToast';
import { fileToCompressedDataUrl } from '../../utils/imageUtils';

type Tab = 'active' | 'archive' | 'import';

interface PendingConfirmation {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'danger' | 'warning' | 'info';
  action: () => void | Promise<void>;
}

const normalizeSearch = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export const SupervisorPanel: React.FC<{ initialTab?: Tab }> = ({ initialTab = 'active' }) => {
  const { workers, addWorker, updateWorker, toggleWorkerActive, user, sections, addSection } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;
  const canImport = user?.role === UserRole.ADMIN;

  const sanitizeTab = (tab: Tab): Tab => {
    if (tab === 'import' && !canImport) return 'active';
    if (tab === 'archive' && !canEdit) return 'active';
    return tab;
  };

  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<Tab>(() => sanitizeTab(initialTab));
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);

  const [editingWorker, setEditingWorker] = useState<Partial<Worker>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isAddingSection, setIsAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  const effectiveTab = sanitizeTab(activeTab);

  const filteredWorkers = useMemo(() => {
    const term = normalizeSearch(search);
    const rutTerm = search.replace(/[^0-9kK]/g, '').toUpperCase();
    const isArchive = effectiveTab === 'archive';
    return workers.filter(worker => {
      if (isArchive ? worker.active : !worker.active) return false;
      if (!term) return true;
      return (
        normalizeSearch(worker.name).includes(term) ||
        normalizeSearch(worker.section).includes(term) ||
        (rutTerm.length > 0 && cleanRut(worker.rut).includes(rutTerm))
      );
    });
  }, [workers, search, effectiveTab]);

  const pageSize = APP_CONFIG.limits.workersPageSize;
  const totalPages = Math.max(1, Math.ceil(filteredWorkers.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedWorkers = useMemo(
    () => filteredWorkers.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredWorkers, safePage, pageSize]
  );

  useEffect(() => {
    setPage(1);
  }, [search, effectiveTab]);

  const openCreateModal = () => {
    setEditingWorker({ shift: 'Mañana' });
    setFormErrors({});
    setIsAddingSection(false);
    setNewSectionName('');
    setIsModalOpen(true);
  };

  const openEditModal = (worker: Worker) => {
    setEditingWorker(worker);
    setFormErrors({});
    setIsAddingSection(false);
    setNewSectionName('');
    setIsModalOpen(true);
  };

  const handleSave = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (isSaving) return;
    const errors: Record<string, string> = {};

    const name = (editingWorker.name ?? '').trim();
    const section = (editingWorker.section ?? '').trim();
    const rut = editingWorker.rut ?? '';

    if (name.length < 4) errors.name = 'Mínimo 4 caracteres.';
    else if (name.length > 120) errors.name = 'Máximo 120 caracteres.';

    const rutError = getRutError(rut);
    if (rutError) errors.rut = rutError;

    const clean = cleanRut(rut);
    if (!rutError && workers.some(w => cleanRut(w.rut) === clean && w.id !== editingWorker.id)) {
      errors.rut = 'RUT duplicado.';
    }

    if (!section) errors.section = 'Requerido.';

    const hireDateStr = (editingWorker.hireDate ?? '').trim();
    const hireDate = parseDateKey(hireDateStr);
    const todayStr = formatDateKey(new Date());
    if (!hireDateStr || !hireDate) errors.hireDate = 'Fecha inválida.';
    else if (hireDateStr > todayStr) errors.hireDate = 'No puede ser futura.';
    else if (!validateYearRange(hireDate)) errors.hireDate = 'El año debe estar entre 1900 y 2050.';

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    const payload: Worker = {
      id: editingWorker.id ?? '',
      name,
      rut: formatRut(rut),
      section,
      jobTitle: (editingWorker.jobTitle ?? '').trim().slice(0, 80),
      hireDate: hireDateStr,
      photo: editingWorker.photo,
      active: editingWorker.active ?? true,
      shift: editingWorker.shift === 'Tarde' ? 'Tarde' : 'Mañana',
    };

    setIsSaving(true);
    try {
      let ok: boolean;
      if (payload.id) {
        ok = await updateWorker(payload);
      } else {
        const { id: _id, active: _active, ...newWorker } = payload;
        ok = await addWorker(newWorker);
      }

      if (!ok) {
        setFormErrors({ rut: 'No se pudo guardar: RUT duplicado o error del servidor.' });
        return;
      }
      showToast(payload.id ? 'Trabajador actualizado' : 'Trabajador creado', 'success');
      setIsModalOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePhotoChange = async (file: File | undefined) => {
    if (!file) return;
    setIsProcessingPhoto(true);
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      setEditingWorker(prev => ({ ...prev, photo: dataUrl }));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo procesar la imagen.', 'error');
    } finally {
      setIsProcessingPhoto(false);
    }
  };

  const handleToggleActive = (worker: Worker) => {
    const archiving = worker.active;
    setPendingConfirmation({
      isOpen: true,
      title: `${archiving ? 'Archivar' : 'Restaurar'} trabajador`,
      message: archiving
        ? `¿Ocultar a ${worker.name}? Podrás restaurarlo desde Archivo.`
        : `¿Reactivar a ${worker.name}?`,
      type: archiving ? 'danger' : 'info',
      action: async () => {
        const ok = await toggleWorkerActive(worker.id);
        showToast(
          ok
            ? `Trabajador ${archiving ? 'archivado' : 'restaurado'}`
            : 'No se pudo cambiar el estado del trabajador.',
          ok ? 'success' : 'error'
        );
        setPendingConfirmation(null);
      },
    });
  };

  const handleAddSection = async () => {
    const name = newSectionName.trim();
    if (!name) {
      setFormErrors(prev => ({ ...prev, section: 'El nombre de la sección no puede estar vacío.' }));
      return;
    }
    const added = await addSection(name);
    if (!added) {
      setFormErrors(prev => ({ ...prev, section: 'Esa sección ya existe o no se pudo crear.' }));
      return;
    }
    setEditingWorker(prev => ({ ...prev, section: name }));
    setNewSectionName('');
    setIsAddingSection(false);
    setFormErrors(prev => {
      const { section: _section, ...rest } = prev;
      return rest;
    });
  };

  if (effectiveTab === 'import') {
    return (
      <div className="animate-fadeIn">
        <div className="mb-4 flex items-center gap-2">
          <Button variant="ghost" onClick={() => setActiveTab('active')} icon="chevronLeft">Volver</Button>
          <h2 className="text-xl font-black dark:text-white">Importación masiva</h2>
        </div>
        <ImportsView />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto pb-8 animate-fadeIn relative">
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

      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6 bg-white dark:bg-gray-800 p-4 rounded-3xl shadow-xs border border-slate-100 dark:border-gray-700">
        <div className="flex p-1 bg-slate-100 dark:bg-gray-900/50 rounded-xl">
          <button
            onClick={() => setActiveTab('active')}
            className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${effectiveTab === 'active' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Activos
          </button>
          {canEdit && (
            <button
              onClick={() => setActiveTab('archive')}
              className={`px-4 py-2 rounded-lg text-sm font-bold transition-all flex items-center gap-2 ${effectiveTab === 'archive' ? 'bg-white dark:bg-gray-700 shadow text-slate-800 dark:text-white' : 'text-slate-500'}`}
            >
              <Icon name="archive" className="w-4 h-4" /> Archivo
            </button>
          )}
        </div>

        <div className="flex-1 w-full lg:w-auto flex gap-3">
          <Input
            icon={<Icon name="search" />}
            placeholder="Buscar por nombre, RUT o sección…"
            value={search}
            onChange={event => setSearch(event.target.value)}
            aria-label="Buscar trabajadores"
          />
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => setViewMode('grid')}
            aria-label="Vista de tarjetas"
            aria-pressed={viewMode === 'grid'}
            className={`p-3 rounded-xl transition-colors ${viewMode === 'grid' ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300' : 'hover:bg-slate-50 dark:hover:bg-gray-700 text-slate-400'}`}
          >
            <Icon name="grid" />
          </button>
          <button
            onClick={() => setViewMode('list')}
            aria-label="Vista de lista"
            aria-pressed={viewMode === 'list'}
            className={`p-3 rounded-xl transition-colors ${viewMode === 'list' ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300' : 'hover:bg-slate-50 dark:hover:bg-gray-700 text-slate-400'}`}
          >
            <Icon name="list" />
          </button>

          {canImport && <Button onClick={() => setActiveTab('import')} variant="secondary" icon="upload" className="ml-2">Importar</Button>}
          {canEdit && <Button onClick={openCreateModal} icon="plus" className="ml-2">Nuevo</Button>}
        </div>
      </div>

      {filteredWorkers.length === 0 ? (
        <div className="text-center py-20 bg-slate-50 dark:bg-gray-900/30 rounded-3xl border-2 border-dashed border-slate-200 dark:border-gray-700">
          <p className="text-slate-500 font-medium">
            {search ? 'Sin resultados para la búsqueda.' : effectiveTab === 'archive' ? 'No hay trabajadores archivados.' : 'Aún no hay trabajadores.'}
          </p>
        </div>
      ) : (
        <>
          <div className={viewMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5' : 'flex flex-col gap-2'}>
            {pagedWorkers.map(worker => (
              <Card key={worker.id} className={`p-5 group transition-all ${viewMode === 'list' ? 'flex flex-row items-center justify-between' : ''} ${!worker.active ? 'grayscale opacity-75' : ''}`}>
                <div className={`flex ${viewMode === 'grid' ? 'flex-col items-start' : 'items-center gap-4'}`}>
                  <div className="relative mb-3">
                    <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-gray-700 flex items-center justify-center overflow-hidden border border-slate-200 dark:border-gray-600">
                      {worker.photo
                        ? <img src={worker.photo} alt={worker.name} className="w-full h-full object-cover" />
                        : <span className="font-bold text-lg text-slate-400">{worker.name[0] ?? '?'}</span>}
                    </div>
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800 dark:text-white truncate max-w-[180px]">{worker.name}</h3>
                    <p className="text-xs font-mono text-slate-500 bg-slate-100 dark:bg-gray-700 dark:text-gray-300 px-1.5 rounded inline-block mt-1">{worker.rut}</p>
                  </div>
                </div>

                <div className={`mt-4 flex flex-wrap gap-2 ${viewMode === 'list' ? '!mt-0' : ''}`}>
                  <Badge className="bg-indigo-50 text-indigo-700 border-indigo-100 dark:bg-indigo-900/30 dark:text-indigo-300">{worker.section}</Badge>
                  <Badge className="bg-slate-100 text-slate-600 dark:bg-gray-700 dark:text-gray-300">{worker.shift}</Badge>
                  {worker.jobTitle && <Badge className="bg-white border-slate-200 text-slate-500 dark:bg-gray-800 dark:text-gray-300">{worker.jobTitle}</Badge>}
                </div>

                {canEdit && (
                  <div className={`flex gap-2 mt-4 pt-4 border-t border-slate-50 dark:border-gray-700/50 w-full ${viewMode === 'list' ? '!w-auto !mt-0 !pt-0 !border-0' : ''}`}>
                    <Button size="sm" variant="soft" className="flex-1" icon="edit" onClick={() => openEditModal(worker)}>Editar</Button>
                    <Button
                      size="sm"
                      variant={worker.active ? 'danger' : 'primary'}
                      className="flex-1"
                      icon={worker.active ? 'archive' : 'refresh'}
                      onClick={() => handleToggleActive(worker)}
                    >
                      {worker.active ? 'Archivar' : 'Restaurar'}
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="mt-6 flex items-center justify-between bg-white dark:bg-gray-800 px-4 py-3 rounded-2xl border border-slate-100 dark:border-gray-700">
              <span className="text-xs font-semibold text-slate-500 dark:text-gray-400">
                Mostrando {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredWorkers.length)} de {filteredWorkers.length}
              </span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={safePage <= 1} icon="chevronLeft">
                  Anterior
                </Button>
                <span className="text-xs font-bold px-2 dark:text-gray-300">{safePage} / {totalPages}</span>
                <Button size="sm" variant="secondary" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={safePage >= totalPages} icon="chevronRight">
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <BaseModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingWorker.id ? `Editar: ${editingWorker.name ?? ''}` : 'Nuevo ingreso'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsModalOpen(false)} disabled={isSaving}>Cancelar</Button>
            <Button type="submit" form="worker-form" icon="check" isLoading={isSaving}>Guardar</Button>
          </>
        }
      >
        <form id="worker-form" className="space-y-5 p-1" onSubmit={e => void handleSave(e)} noValidate>
          <div className="flex flex-col items-center gap-2">
            <label className="w-24 h-24 rounded-full bg-slate-50 dark:bg-gray-900 border-2 border-dashed border-slate-300 hover:border-indigo-500 flex items-center justify-center cursor-pointer relative overflow-hidden">
              {editingWorker.photo
                ? <img src={editingWorker.photo} alt="Foto del trabajador" className="w-full h-full object-cover" />
                : <Icon name="camera" className="text-slate-300" />}
              {isProcessingPhoto && (
                <span className="absolute inset-0 bg-white/70 flex items-center justify-center">
                  <span className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                </span>
              )}
              <input
                type="file"
                className="hidden"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Subir foto"
                onChange={event => {
                  void handlePhotoChange(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            {editingWorker.photo && (
              <button
                type="button"
                onClick={() => setEditingWorker(prev => ({ ...prev, photo: undefined }))}
                className="text-xs font-bold text-red-500 hover:underline"
              >
                Quitar foto
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Nombre"
              value={editingWorker.name ?? ''}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setEditingWorker(prev => ({ ...prev, name: event.target.value }))}
              error={formErrors.name}
              maxLength={120}
              autoComplete="name"
            />
            <Input
              label="RUT"
              value={editingWorker.rut ?? ''}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setEditingWorker(prev => ({ ...prev, rut: event.target.value }))}
              error={formErrors.rut}
              placeholder="12.345.678-9"
              maxLength={20}
              inputMode="text"
            />

            <div className="sm:col-span-2">
              <label htmlFor="worker-section" className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Sección</label>
              {!isAddingSection ? (
                <div className="flex gap-2">
                  <select
                    id="worker-section"
                    className="w-full px-4 py-3 rounded-xl border bg-slate-50 dark:bg-gray-900 dark:text-white outline-none border-slate-200 dark:border-gray-700"
                    value={editingWorker.section ?? ''}
                    onChange={event => setEditingWorker(prev => ({ ...prev, section: event.target.value }))}
                  >
                    <option value="">Seleccione…</option>
                    {sections.map(section => <option key={section} value={section}>{section}</option>)}
                  </select>
                  <button type="button" onClick={() => setIsAddingSection(true)} aria-label="Agregar sección" className="p-3 bg-indigo-50 text-indigo-600 rounded-xl dark:bg-indigo-900/30 dark:text-indigo-300">
                    <Icon name="plus" />
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    autoFocus
                    type="text"
                    value={newSectionName}
                    onChange={event => setNewSectionName(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void handleAddSection();
                      }
                    }}
                    className="flex-1 px-4 py-3 rounded-xl border outline-none bg-white dark:bg-gray-900 dark:text-white border-slate-200 dark:border-gray-700"
                    placeholder="Nueva sección"
                    maxLength={80}
                  />
                  <button type="button" onClick={() => void handleAddSection()} aria-label="Confirmar sección" className="px-3 bg-indigo-600 text-white rounded-xl"><Icon name="check" /></button>
                  <button type="button" onClick={() => setIsAddingSection(false)} aria-label="Cancelar sección" className="px-3 bg-slate-200 text-slate-600 rounded-xl">✕</button>
                </div>
              )}
              {formErrors.section && <p className="text-red-500 text-xs mt-1 font-bold">{formErrors.section}</p>}
            </div>

            <Input
              label="Cargo"
              value={editingWorker.jobTitle ?? ''}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setEditingWorker(prev => ({ ...prev, jobTitle: event.target.value }))}
              maxLength={80}
            />

            <div>
              <label htmlFor="worker-shift" className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Turno</label>
              <select
                id="worker-shift"
                className="w-full px-4 py-3 rounded-xl border outline-none bg-slate-50 dark:bg-gray-900 dark:text-white border-slate-200 dark:border-gray-700"
                value={editingWorker.shift ?? 'Mañana'}
                onChange={event => setEditingWorker(prev => ({ ...prev, shift: event.target.value === 'Tarde' ? 'Tarde' : 'Mañana' }))}
              >
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="worker-hire-date" className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Fecha contrato</label>
              <input
                id="worker-hire-date"
                type="date"
                min="1900-01-01"
                max="2050-12-31"
                className="w-full px-4 py-3 rounded-xl border outline-none bg-slate-50 dark:bg-gray-900 dark:text-white border-slate-200 dark:border-gray-700"
                value={editingWorker.hireDate ?? ''}
                onChange={event => setEditingWorker(prev => ({ ...prev, hireDate: event.target.value }))}
              />
              {formErrors.hireDate && <p className="text-red-500 text-xs mt-1 font-bold">{formErrors.hireDate}</p>}
            </div>
          </div>
        </form>
      </BaseModal>
    </div>
  );
};
