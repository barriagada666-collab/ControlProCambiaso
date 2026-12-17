import React, { useEffect, useState } from 'react';
import { Badge, Button, Card, ConfirmationModal, Icon, Input, Toast } from '../../components/common/UiComponents';
import { DEFAULT_REASONS_CATALOG, STATUS_CONFIG } from '../../config/appConfig';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../hooks/useToast';
import { UserRole } from '../../types/domain';
import { getSectionBadgeStyle, getSectionColor, SECTION_COLOR_PALETTE } from '../../utils/sectionColors';
import { CatalogView } from '../catalog/CatalogView';
import {
  HolidaysAndExceptionsTab,
  PlanningAuditTab,
  SectionScheduleMatrixTab,
  ShiftsConfigTab,
  WorkSchedulesTab,
} from './PlanningMaintainerTabs';

type MaintainerTab =
  | 'sections'
  | 'sectionSchedules'
  | 'workSchedules'
  | 'shifts'
  | 'holidays'
  | 'types'
  | 'reasons'
  | 'colors'
  | 'params'
  | 'planningAudit';

export const MaintainersView: React.FC = () => {
  const {
    user,
    workers,
    sections,
    sectionItems,
    catalog,
    reasonsCatalog,
    systemParams,
    addSection,
    updateSection,
    deleteSection,
    saveReasonsCatalog,
    saveSystemParams,
  } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const isAdmin = user?.role === UserRole.ADMIN;
  const [tab, setTab] = useState<MaintainerTab>('sections');

  // Secciones CRUD + color
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionColor, setNewSectionColor] = useState<string>(SECTION_COLOR_PALETTE[0]);
  const [editingSec, setEditingSec] = useState<{ idOrName: string; name: string; color: string } | null>(null);
  const [confirmDeleteSec, setConfirmDeleteSec] = useState<string | null>(null);
  const [savingSec, setSavingSec] = useState(false);
  const [deletingSec, setDeletingSec] = useState(false);

  // Motivos CRUD
  const [newReason, setNewReason] = useState('');
  const [savingReasons, setSavingReasons] = useState(false);

  // Parámetros editables si Admin
  const [minRate, setMinRate] = useState(Math.round(systemParams.minAttendanceThreshold * 100));
  const [maxConsec, setMaxConsec] = useState(systemParams.maxConsecutiveAbsences);
  const [defaultShift, setDefaultShift] = useState<'Mañana' | 'Tarde' | 'Noche'>(systemParams.defaultShift);
  const [savingParams, setSavingParams] = useState(false);

  useEffect(() => {
    setMinRate(Math.round(systemParams.minAttendanceThreshold * 100));
    setMaxConsec(systemParams.maxConsecutiveAbsences);
    setDefaultShift(systemParams.defaultShift);
  }, [systemParams]);

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSectionName.trim() || savingSec) return;
    setSavingSec(true);
    try {
      const ok = await addSection(newSectionName.trim(), newSectionColor);
      if (ok) {
        showToast('Sección agregada con color único', 'success');
        setNewSectionName('');
      } else {
        showToast('No se pudo crear la sección (verifica que no exista).', 'error');
      }
    } finally {
      setSavingSec(false);
    }
  };

  const handleSaveSectionEdit = async () => {
    if (!editingSec || savingSec) return;
    if (!editingSec.name.trim()) {
      showToast('El nombre de la sección es obligatorio.', 'error');
      return;
    }
    setSavingSec(true);
    try {
      const ok = await updateSection(editingSec.idOrName, {
        name: editingSec.name.trim(),
        color: editingSec.color,
      });
      if (ok) {
        showToast('Sección y color actualizados', 'success');
        setEditingSec(null);
      } else {
        showToast('No se pudo actualizar la sección.', 'error');
      }
    } finally {
      setSavingSec(false);
    }
  };

  const handleAddReason = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newReason.trim();
    if (trimmed.length < 2 || savingReasons) return;
    if (reasonsCatalog.some(r => r.toLowerCase() === trimmed.toLowerCase())) {
      showToast('Ese motivo ya existe en el catálogo.', 'error');
      return;
    }
    setSavingReasons(true);
    try {
      const ok = await saveReasonsCatalog([...reasonsCatalog, trimmed]);
      if (ok) {
        setNewReason('');
        showToast('Motivo agregado al catálogo', 'success');
      } else {
        showToast('No se pudo guardar el motivo.', 'error');
      }
    } finally {
      setSavingReasons(false);
    }
  };

  const handleDeleteReason = async (reason: string) => {
    if (savingReasons) return;
    if (reasonsCatalog.length <= 1) {
      showToast('Debe existir al menos un motivo configurado.', 'error');
      return;
    }
    setSavingReasons(true);
    try {
      const ok = await saveReasonsCatalog(reasonsCatalog.filter(r => r !== reason));
      if (ok) showToast('Motivo eliminado', 'success');
      else showToast('No se pudo eliminar el motivo.', 'error');
    } finally {
      setSavingReasons(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      <div>
        <h2 className="text-2xl font-black text-slate-800 dark:text-white flex items-center gap-2">
          <Icon name="settings" className="w-6 h-6 text-indigo-600" />
          Mantenedores del Sistema
        </h2>
        <p className="text-slate-500 dark:text-gray-400 text-sm">
          Secciones, catálogo administrable de novedades, motivos frecuentes, paleta visual y parámetros.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5 bg-white dark:bg-gray-800 p-1.5 rounded-2xl border border-slate-100 dark:border-gray-700 w-fit max-w-full">
        {[
          { id: 'sections' as const, label: 'Secciones', icon: 'grid' },
          { id: 'sectionSchedules' as const, label: 'Jornadas por Sección', icon: 'calendar' },
          { id: 'workSchedules' as const, label: 'Jornadas M/T/N', icon: 'history' },
          { id: 'shifts' as const, label: 'Turnos A/B/C/D', icon: 'users' },
          { id: 'holidays' as const, label: 'Feriados Chile', icon: 'sparkles' },
          { id: 'types' as const, label: 'Tipos de novedades', icon: 'list' },
          { id: 'reasons' as const, label: 'Motivos', icon: 'file' },
          { id: 'colors' as const, label: 'Colores', icon: 'sparkles' },
          { id: 'params' as const, label: 'Parámetros', icon: 'settings' },
          { id: 'planningAudit' as const, label: 'Auditoría', icon: 'shield' },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap ${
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

      {tab === 'sections' && (
        <div className="space-y-6">
          <Card className="p-5">
            <h3 className="font-bold text-slate-800 dark:text-white mb-3">Crear nueva sección con color identificador</h3>
            <form onSubmit={handleAddSection} className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[220px]">
                <Input
                  label="Nombre de sección"
                  value={newSectionName}
                  onChange={e => setNewSectionName(e.target.value)}
                  placeholder="Ej: Termoformado"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">Color único</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={newSectionColor}
                    onChange={e => setNewSectionColor(e.target.value)}
                    aria-label="Color de nueva sección"
                    className="w-11 h-11 rounded-xl border border-slate-200 cursor-pointer"
                  />
                  <div className="flex gap-1">
                    {SECTION_COLOR_PALETTE.slice(0, 6).map(hex => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setNewSectionColor(hex)}
                        aria-label={`Color ${hex}`}
                        className={`w-6 h-6 rounded-full border-2 ${newSectionColor === hex ? 'border-slate-900 scale-110' : 'border-transparent'}`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <Button type="submit" icon="plus" isLoading={savingSec}>Agregar Sección</Button>
            </form>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sections.map(secName => {
              const secItem = sectionItems.find(s => s.name.toLowerCase() === secName.toLowerCase());
              const color = getSectionColor(secName, sectionItems);
              const countWorkers = workers.filter(w => w.section.toLowerCase() === secName.toLowerCase()).length;
              const isEditing = editingSec?.idOrName === (secItem?.id ?? secName);

              return (
                <Card key={secName} className="p-4 border-l-4" style={{ borderLeftColor: color }}>
                  {isEditing ? (
                    <div className="space-y-3">
                      <Input
                        label="Nombre"
                        value={editingSec.name}
                        onChange={e => setEditingSec(prev => prev && { ...prev, name: e.target.value })}
                      />
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={editingSec.color}
                          onChange={e => setEditingSec(prev => prev && { ...prev, color: e.target.value })}
                          className="w-10 h-10 rounded-lg border cursor-pointer"
                        />
                        <span className="font-mono text-xs text-slate-500">{editingSec.color}</span>
                      </div>
                      <div className="flex gap-2 justify-end">
                        <Button size="sm" variant="ghost" disabled={savingSec} onClick={() => setEditingSec(null)}>Cancelar</Button>
                        <Button size="sm" isLoading={savingSec} onClick={() => void handleSaveSectionEdit()}>Guardar</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-3 py-1 rounded-full text-sm font-black border" style={getSectionBadgeStyle(color)}>
                          {secName}
                        </span>
                        <span className="text-xs font-mono text-slate-400">{color}</span>
                      </div>
                      <div className="text-xs text-slate-500">{countWorkers} trabajador(es) asignados</div>
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-gray-700">
                        <Button
                          size="sm"
                          variant="soft"
                          onClick={() => setEditingSec({ idOrName: secItem?.id ?? secName, name: secName, color })}
                        >
                          Editar nombre / color
                        </Button>
                        {isAdmin && countWorkers === 0 && (
                          <Button size="sm" variant="danger" onClick={() => setConfirmDeleteSec(secName)}>
                            Eliminar
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'sectionSchedules' && <SectionScheduleMatrixTab showToast={showToast} />}
      {tab === 'workSchedules' && <WorkSchedulesTab showToast={showToast} />}
      {tab === 'shifts' && <ShiftsConfigTab showToast={showToast} />}
      {tab === 'holidays' && <HolidaysAndExceptionsTab showToast={showToast} />}
      {tab === 'planningAudit' && <PlanningAuditTab />}

      {tab === 'types' && <CatalogView />}

      {tab === 'reasons' && (
        <Card className="p-6 space-y-5">
          <div className="flex flex-col md:flex-row justify-between gap-3 items-start md:items-center">
            <div>
              <h3 className="font-bold text-lg text-slate-800 dark:text-white">Catálogo de Motivos Frecuentes</h3>
              <p className="text-xs text-slate-500">Se sugieren automáticamente en el modal de registro diario de novedades.</p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              isLoading={savingReasons}
              onClick={async () => {
                setSavingReasons(true);
                try {
                  const ok = await saveReasonsCatalog(DEFAULT_REASONS_CATALOG);
                  showToast(ok ? 'Motivos restaurados' : 'Error al restaurar motivos', ok ? 'success' : 'error');
                } finally {
                  setSavingReasons(false);
                }
              }}
            >
              Restaurar sugeridos
            </Button>
          </div>

          <form onSubmit={handleAddReason} className="flex gap-2">
            <Input
              value={newReason}
              onChange={e => setNewReason(e.target.value)}
              placeholder="Ej: Control médico preventivo"
            />
            <Button type="submit" icon="plus" isLoading={savingReasons}>Agregar Motivo</Button>
          </form>

          <div className="flex flex-wrap gap-2">
            {reasonsCatalog.map(reason => (
              <div
                key={reason}
                className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-gray-700 text-sm font-semibold text-slate-700 dark:text-gray-200"
              >
                <span>{reason}</span>
                <button
                  type="button"
                  disabled={savingReasons}
                  onClick={() => void handleDeleteReason(reason)}
                  aria-label={`Quitar ${reason}`}
                  className="text-slate-500 hover:text-red-600 disabled:opacity-40 font-bold"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === 'colors' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-5 space-y-3">
            <h3 className="font-bold text-slate-800 dark:text-white">Identidad Visual de Secciones</h3>
            <p className="text-xs text-slate-500">Colores fríos/corporativos dedicados únicamente a identificar áreas operativas.</p>
            <div className="space-y-2">
              {sections.map(sec => {
                const color = getSectionColor(sec, sectionItems);
                return (
                  <div key={sec} className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 dark:border-gray-700">
                    <span className="px-3 py-1 rounded-full text-xs font-black border" style={getSectionBadgeStyle(color)}>
                      {sec}
                    </span>
                    <span className="font-mono text-xs text-slate-500">{color}</span>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="font-bold text-slate-800 dark:text-white">Colores de Estados y Novedades</h3>
            <p className="text-xs text-slate-500">Indicadores exclusivos del calendario, Carta Gantt y KPIs de asistencia.</p>
            <div className="space-y-2">
              {catalog.filter(item => !item.isHistorical).map(item => (
                <div key={item.id} className="flex items-center justify-between p-2.5 rounded-xl border border-slate-100 dark:border-gray-700">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-white font-black text-xs"
                      style={{ backgroundColor: item.color }}
                    >
                      {item.shortCode}
                    </span>
                    <span className="font-bold text-sm">{item.name}</span>
                  </div>
                  <Badge>{item.category ?? STATUS_CONFIG[item.baseStatus]?.label ?? item.baseStatus}</Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === 'params' && (
        <Card className="p-6 space-y-4">
          <h3 className="font-bold text-lg text-slate-800 dark:text-white">Parámetros Operativos Vigentes</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Input
              label="Meta mínima de asistencia (%)"
              type="number"
              min={10}
              max={100}
              disabled={!isAdmin}
              value={minRate}
              onChange={e => setMinRate(Number(e.target.value))}
            />
            <Input
              label="Umbral alerta ausencias consecutivas"
              type="number"
              min={1}
              max={30}
              disabled={!isAdmin}
              value={maxConsec}
              onChange={e => setMaxConsec(Number(e.target.value))}
            />
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">Jornada por defecto</label>
              <select
                disabled={!isAdmin}
                value={defaultShift}
                onChange={e => setDefaultShift(e.target.value as 'Mañana' | 'Tarde' | 'Noche')}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
              >
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
                <option value="Noche">Noche</option>
              </select>
            </div>
          </div>
          {isAdmin ? (
            <div className="flex justify-end">
              <Button
                isLoading={savingParams}
                onClick={async () => {
                  if (!Number.isFinite(minRate) || minRate < 10 || minRate > 100) {
                    showToast('La meta de asistencia debe estar entre 10% y 100%.', 'error');
                    return;
                  }
                  if (!Number.isFinite(maxConsec) || maxConsec < 1 || maxConsec > 30) {
                    showToast('El umbral de días consecutivos debe estar entre 1 y 30.', 'error');
                    return;
                  }
                  setSavingParams(true);
                  try {
                    const ok = await saveSystemParams({
                      ...systemParams,
                      minAttendanceThreshold: Math.min(1, Math.max(0.1, minRate / 100)),
                      maxConsecutiveAbsences: Math.min(30, Math.max(1, maxConsec)),
                      defaultShift,
                    });
                    showToast(ok ? 'Parámetros guardados' : 'Error guardando parámetros', ok ? 'success' : 'error');
                  } finally {
                    setSavingParams(false);
                  }
                }}
              >
                Guardar parámetros
              </Button>
            </div>
          ) : (
            <p className="text-xs text-amber-600 font-semibold">
              Solo el perfil Administrador puede modificar parámetros globales.
            </p>
          )}
        </Card>
      )}

      {confirmDeleteSec && (
        <ConfirmationModal
          isOpen
          title="Eliminar sección"
          message={`¿Confirmas eliminar la sección "${confirmDeleteSec}"?`}
          type="danger"
          isLoading={deletingSec}
          onCancel={() => { if (!deletingSec) setConfirmDeleteSec(null); }}
          onConfirm={async () => {
            if (deletingSec) return;
            const target = confirmDeleteSec;
            setDeletingSec(true);
            try {
              const ok = await deleteSection(target);
              setConfirmDeleteSec(null);
              showToast(ok ? 'Sección eliminada' : 'No se pudo eliminar la sección', ok ? 'success' : 'error');
            } finally {
              setDeletingSec(false);
            }
          }}
        />
      )}
    </div>
  );
};
