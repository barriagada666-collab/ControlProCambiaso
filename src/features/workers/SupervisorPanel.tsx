import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { Button, Input, Card, Icon, BaseModal, Badge, Toast, ConfirmationModal } from '../../components/common/UiComponents';
import { validateRut, formatRut, getRutError, cleanRut } from '../../utils/rutUtils';
import { validateYearRange } from '../../utils/dateUtils';
import { Worker, UserRole } from '../../types/domain';
import { ImportsView } from '../imports/ImportsView';

export const SupervisorPanel: React.FC<{ initialTab?: 'active' | 'archive' | 'import' }> = ({ initialTab = 'active' }) => {
  const { workers, addWorker, updateWorker, toggleWorkerActive, user, sections, addSection } = useApp();
  const [search, setSearch] = useState('');
  
  // View State
  const [activeTab, setActiveTab] = useState<'active' | 'archive' | 'import'>(initialTab);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  
  // Modals & Feedback
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{isOpen: boolean, title: string, msg: string, action: () => void} | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  
  // Form State
  const [editingWorker, setEditingWorker] = useState<Partial<Worker>>({});
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isAddingSection, setIsAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;
  const canImport = user?.role === UserRole.ADMIN;

  const filteredWorkers = useMemo(() => {
    const isArchive = activeTab === 'archive';
    return workers.filter(w => 
      (isArchive ? !w.active : w.active) &&
      (w.name.toLowerCase().includes(search.toLowerCase()) || w.rut.includes(search) || w.section.toLowerCase().includes(search.toLowerCase()))
    );
  }, [workers, search, activeTab]);

  const showToast = (msg: string, type: 'success' | 'error') => {
      setToast({ msg, type });
      setTimeout(() => setToast(null), 3000);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (!editingWorker.name || editingWorker.name.length < 4) errors.name = "Mínimo 4 caracteres.";
    
    const rutError = getRutError(editingWorker.rut || '');
    if (rutError) errors.rut = rutError;

    const clean = cleanRut(editingWorker.rut || '');
    const duplicate = workers.find(w => cleanRut(w.rut) === clean && w.id !== editingWorker.id);
    if (duplicate) errors.rut = "RUT duplicado.";

    if (!editingWorker.section) errors.section = "Requerido.";
    
    const hireDate = new Date(editingWorker.hireDate || '');
    if (isNaN(hireDate.getTime())) errors.hireDate = "Fecha inválida.";
    else {
        if (hireDate > new Date()) errors.hireDate = "No puede ser futura.";
        if (!validateYearRange(hireDate)) errors.hireDate = "Año debe ser 1900-2050.";
    }

    if (Object.keys(errors).length > 0) {
        setFormErrors(errors);
        return;
    }

    const payload = { 
        ...editingWorker, 
        rut: formatRut(editingWorker.rut || ''), 
        shift: editingWorker.shift || 'Mañana',
        active: editingWorker.id ? editingWorker.active : true 
    } as Worker;

    if (payload.id) {
        updateWorker(payload);
        showToast("Trabajador actualizado", 'success');
    } else {
       addWorker(payload);
       showToast("Trabajador creado", 'success');
    }
    setIsModalOpen(false);
  };

  const handleToggleActive = (id: string, currentStatus: boolean, name: string) => {
      const action = currentStatus ? "archivar" : "restaurar";
      setConfirmModal({
          isOpen: true,
          title: `${currentStatus ? 'Archivar' : 'Restaurar'} Trabajador`,
          msg: `¿${action === 'archivar' ? 'Ocultar' : 'Reactivar'} a ${name}?`,
          action: () => {
              toggleWorkerActive(id);
              showToast(`Trabajador ${action === 'archivar' ? 'archivado' : 'restaurado'}`, 'success');
              setConfirmModal(null);
          }
      });
  };

  const handleAddSection = () => {
    if (newSectionName.trim()) {
        addSection(newSectionName.trim());
        setEditingWorker({ ...editingWorker, section: newSectionName.trim() });
        setIsAddingSection(false);
        setNewSectionName('');
    }
  };

  if (activeTab === 'import') {
      return (
          <div className="animate-fadeIn">
              <div className="mb-4 flex items-center gap-2">
                  <Button variant="ghost" onClick={() => setActiveTab('active')} icon="chevronLeft">Volver</Button>
                  <h2 className="text-xl font-black dark:text-white">Importación Masiva</h2>
              </div>
              <ImportsView />
          </div>
      );
  }

  return (
    <div className="max-w-7xl mx-auto pb-8 animate-fadeIn relative">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.msg} type={toast.type} /></div>}
      
      {confirmModal && (
          <ConfirmationModal 
              isOpen={confirmModal.isOpen}
              title={confirmModal.title}
              message={confirmModal.msg}
              onConfirm={confirmModal.action}
              onCancel={() => setConfirmModal(null)}
          />
      )}

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 mb-6 bg-white dark:bg-gray-800 p-4 rounded-3xl shadow-xs border border-slate-100 dark:border-gray-700">
         <div className="flex p-1 bg-slate-100 dark:bg-gray-900/50 rounded-xl">
             <button onClick={() => setActiveTab('active')} className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${activeTab === 'active' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}>Activos</button>
             <button onClick={() => setActiveTab('archive')} className={`px-4 py-2 rounded-lg text-sm font-bold transition-all flex items-center gap-2 ${activeTab === 'archive' ? 'bg-white dark:bg-gray-700 shadow text-slate-800 dark:text-white' : 'text-slate-500'}`}>
                 <Icon name="archive" className="w-4 h-4"/> Archivo
             </button>
         </div>

         <div className="flex-1 w-full lg:w-auto flex gap-3">
             <Input icon={<Icon name="search" />} placeholder="Buscar..." value={search} onChange={(e: any) => setSearch(e.target.value)} className="w-full" />
         </div>
         
         <div className="flex gap-2">
            <button onClick={() => setViewMode('grid')} className={`p-3 rounded-xl ${viewMode === 'grid' ? 'bg-indigo-50 text-indigo-600' : 'hover:bg-slate-50 text-slate-400'}`}><Icon name="grid" /></button>
            <button onClick={() => setViewMode('list')} className={`p-3 rounded-xl ${viewMode === 'list' ? 'bg-indigo-50 text-indigo-600' : 'hover:bg-slate-50 text-slate-400'}`}><Icon name="list" /></button>
            
            {canImport && <Button onClick={() => setActiveTab('import')} variant="secondary" icon="upload" className="ml-2">Importar</Button>}
            {canEdit && <Button onClick={() => { setEditingWorker({}); setFormErrors({}); setIsModalOpen(true); }} icon="plus" className="ml-2">Nuevo</Button>}
         </div>
      </div>

      {/* List */}
      {filteredWorkers.length === 0 ? (
          <div className="text-center py-20 bg-slate-50 dark:bg-gray-900/30 rounded-3xl border-2 border-dashed border-slate-200 dark:border-gray-700">
              <p className="text-slate-500 font-medium">Sin resultados.</p>
          </div>
      ) : (
        <div className={viewMode === 'grid' ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5" : "flex flex-col gap-2"}>
            {filteredWorkers.map(w => (
                <Card key={w.id} className={`p-5 group transition-all ${viewMode === 'list' ? 'flex flex-row items-center justify-between' : ''} ${!w.active ? 'grayscale opacity-75' : ''}`}>
                    <div className={`flex ${viewMode === 'grid' ? 'flex-col items-start' : 'items-center gap-4'}`}>
                        <div className="relative mb-3">
                            <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-gray-700 flex items-center justify-center overflow-hidden border border-slate-200">
                                {w.photo ? <img src={w.photo} className="w-full h-full object-cover" /> : <span className="font-bold text-lg text-slate-400">{w.name[0]}</span>}
                            </div>
                        </div>
                        <div>
                            <h3 className="font-bold text-slate-800 dark:text-white truncate max-w-[180px]">{w.name}</h3>
                            <p className="text-xs font-mono text-slate-500 bg-slate-100 dark:bg-gray-700 px-1.5 rounded inline-block mt-1">{w.rut}</p>
                        </div>
                    </div>
                    
                    <div className={`mt-4 flex flex-wrap gap-2 ${viewMode === 'list' ? '!mt-0' : ''}`}>
                         <Badge className="bg-indigo-50 text-indigo-700 border-indigo-100">{w.section}</Badge>
                         <Badge className="bg-white border-slate-200 text-slate-500">{w.jobTitle}</Badge>
                    </div>

                    {canEdit && (
                        <div className={`flex gap-2 mt-4 pt-4 border-t border-slate-50 dark:border-gray-700/50 w-full ${viewMode === 'list' ? '!w-auto !mt-0 !pt-0 !border-0' : ''}`}>
                            <Button size="sm" variant="soft" className="flex-1" icon="edit" onClick={() => { setEditingWorker(w); setFormErrors({}); setIsModalOpen(true); }}>Editar</Button>
                            <Button size="sm" variant={w.active ? "danger" : "primary"} className="flex-1" icon={w.active ? "archive" : "refresh"} onClick={() => handleToggleActive(w.id, w.active, w.name)}>
                                {w.active ? 'Archivar' : 'Restaurar'}
                            </Button>
                        </div>
                    )}
                </Card>
            ))}
        </div>
      )}

      {/* Edit/Create Modal */}
      <BaseModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        title={editingWorker.id ? `Editar: ${editingWorker.name}` : 'Nuevo Ingreso'}
        footer={<><Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button><Button onClick={handleSave} icon="check">Guardar</Button></>}
      >
         <form className="space-y-5 p-1">
            <div className="flex justify-center">
               <label className="w-24 h-24 rounded-full bg-slate-50 dark:bg-gray-900 border-2 border-dashed border-slate-300 hover:border-indigo-500 flex items-center justify-center cursor-pointer relative overflow-hidden">
                  {editingWorker.photo ? <img src={editingWorker.photo} className="w-full h-full object-cover" /> : <Icon name="camera" className="text-slate-300" />}
                  <input type="file" className="hidden" accept="image/png, image/jpeg" onChange={(e) => {
                      const file = e.target.files?.[0];
                      if(file) {
                          if (file.size > 5*1024*1024) return alert("Max 5MB");
                          const reader = new FileReader();
                          reader.onloadend = () => setEditingWorker({...editingWorker, photo: reader.result as string});
                          reader.readAsDataURL(file);
                      }
                  }}/>
               </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input label="Nombre" value={editingWorker.name || ''} onChange={(e:any) => setEditingWorker({...editingWorker, name: e.target.value})} error={formErrors.name} />
                <Input label="RUT" value={editingWorker.rut || ''} onChange={(e:any) => setEditingWorker({...editingWorker, rut: e.target.value})} error={formErrors.rut} />
                
                <div className="sm:col-span-2">
                     <label className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Sección</label>
                     {!isAddingSection ? (
                         <div className="flex gap-2">
                            <select className="w-full px-4 py-3 rounded-xl border bg-slate-50 dark:bg-gray-900 outline-none border-slate-200 dark:border-gray-700" 
                                value={editingWorker.section || ''} onChange={e => setEditingWorker({...editingWorker, section: e.target.value})}>
                                <option value="">Seleccione...</option>
                                {sections.map(s => <option key={s} value={s}>{s}</option>)}
                            </select>
                            <button type="button" onClick={() => setIsAddingSection(true)} className="p-3 bg-indigo-50 text-indigo-600 rounded-xl"><Icon name="plus" /></button>
                         </div>
                     ) : (
                         <div className="flex gap-2">
                             <input autoFocus type="text" value={newSectionName} onChange={e => setNewSectionName(e.target.value)} className="flex-1 px-4 py-3 rounded-xl border outline-none" placeholder="Nueva Sección" />
                             <button type="button" onClick={handleAddSection} className="px-3 bg-indigo-600 text-white rounded-xl"><Icon name="check" /></button>
                             <button type="button" onClick={() => setIsAddingSection(false)} className="px-3 bg-slate-200 text-slate-600 rounded-xl">✕</button>
                         </div>
                     )}
                     {formErrors.section && <p className="text-red-500 text-xs mt-1 font-bold">{formErrors.section}</p>}
                </div>

                <Input label="Cargo" value={editingWorker.jobTitle || ''} onChange={(e:any) => setEditingWorker({...editingWorker, jobTitle: e.target.value})} />
                
                <div>
                    <label className="block text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1.5">Fecha Contrato</label>
                    <input type="date" min="1900-01-01" max="2050-12-31" 
                        className="w-full px-4 py-3 rounded-xl border outline-none bg-slate-50 dark:bg-gray-900 border-slate-200 dark:border-gray-700"
                        value={editingWorker.hireDate || ''} onChange={e => setEditingWorker({...editingWorker, hireDate: e.target.value})} 
                    />
                    {formErrors.hireDate && <p className="text-red-500 text-xs mt-1 font-bold">{formErrors.hireDate}</p>}
                </div>
            </div>
         </form>
      </BaseModal>
    </div>
  );
};