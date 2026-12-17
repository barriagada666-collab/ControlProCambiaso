import React, { useMemo, useState } from 'react';
import { Badge, BaseModal, Button, Card, Input, Toast } from '../../components/common/UiComponents';
import { useApp } from '../../context/AppContext';
import { HISTORICAL_VARIANTS_INFO, OFFICIAL_ATTENDANCE_CODES } from '../../domain/attendanceCatalog';
import { useToast } from '../../hooks/useToast';
import { AttendanceCatalogItem, AttendanceStatus, UserRole } from '../../types/domain';

const COLOR_PRESETS = [
  '#10b981', '#0d9488', '#ef4444', '#f59e0b', '#ec4899', '#8b5cf6',
  '#3b82f6', '#f97316', '#6366f1', '#0ea5e9', '#14b8a6', '#b91c1c', '#64748b',
];

const OFFICIAL_CODE_SET = new Set<string>(OFFICIAL_ATTENDANCE_CODES);

const BASE_LABELS: Record<AttendanceStatus, string> = {
  [AttendanceStatus.PRESENT]: 'Asistencia / Asistencia con incidencia',
  [AttendanceStatus.LATE]: 'Asistencia con incidencia (Atraso)',
  [AttendanceStatus.ABSENT]: 'Inasistencia (AS / AC)',
  [AttendanceStatus.LIB]: 'Descanso programado (Libre — no es inasistencia)',
  [AttendanceStatus.LICENSE]: 'Ausencia justificada (Licencia médica)',
  [AttendanceStatus.VACATION]: 'Ausencia justificada (Vacaciones)',
  [AttendanceStatus.PERMIT]: 'Permiso Especial (PE — no es inasistencia)',
  [AttendanceStatus.PC]: 'Acuerdo compensatorio (Pacto Compensatorio)',
};

export const CatalogView = () => {
  const { user, catalog, addCatalogItem, updateCatalogItem, toggleCatalogItem } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const isAdmin = user?.role === UserRole.ADMIN;

  const [showHistorical, setShowHistorical] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<AttendanceCatalogItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [baseStatus, setBaseStatus] = useState<AttendanceStatus>(AttendanceStatus.PERMIT);
  const [color, setColor] = useState('#0ea5e9');
  const [requiresReason, setRequiresReason] = useState(false);
  const [requiresDocument, setRequiresDocument] = useState(false);
  const [countsAsAbsence, setCountsAsAbsence] = useState(false);
  const [allowsPeriod, setAllowsPeriod] = useState(false);
  const [requiresAuthorization, setRequiresAuthorization] = useState(false);
  const [requiresSchedule, setRequiresSchedule] = useState(false);
  const [sortOrder, setSortOrder] = useState(150);

  const visibleCatalog = useMemo(
    () =>
      [...catalog]
        .filter(item => (showHistorical ? true : !item.isHistorical))
        .sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name, 'es')),
    [catalog, showHistorical]
  );

  const editingIsOfficial = editing ? OFFICIAL_CODE_SET.has(editing.code.toUpperCase()) : false;

  const openCreate = () => {
    setEditing(null);
    setName('');
    setCode('');
    setShortCode('');
    setBaseStatus(AttendanceStatus.PERMIT);
    setColor('#0ea5e9');
    setRequiresReason(true);
    setRequiresDocument(false);
    setCountsAsAbsence(false);
    setAllowsPeriod(false);
    setRequiresAuthorization(false);
    setRequiresSchedule(false);
    setSortOrder(150);
    setIsModalOpen(true);
  };

  const openEdit = (item: AttendanceCatalogItem) => {
    setEditing(item);
    setName(item.name);
    setCode(item.code);
    setShortCode(item.shortCode);
    setBaseStatus(item.baseStatus);
    setColor(item.color);
    setRequiresReason(item.requiresReason);
    setRequiresDocument(item.requiresDocument);
    setCountsAsAbsence(item.countsAsAbsence);
    setAllowsPeriod(Boolean(item.allowsPeriod));
    setRequiresAuthorization(Boolean(item.requiresAuthorization));
    setRequiresSchedule(Boolean(item.requiresSchedule));
    setSortOrder(item.sortOrder);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      showToast('Solo Administrador puede modificar la definición del catálogo.', 'error');
      return;
    }
    if (name.trim().length < 2 || shortCode.trim().length < 1) {
      showToast('Completa el nombre y la sigla visual (1 a 8 caracteres).', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const ok = await updateCatalogItem(editing.id, {
          name: name.trim(),
          shortCode: shortCode.trim().toUpperCase(),
          ...(editingIsOfficial ? {} : { baseStatus, countsAsAbsence }),
          color,
          requiresReason,
          requiresDocument,
          allowsPeriod,
          requiresAuthorization,
          requiresSchedule,
          sortOrder,
        });
        if (ok) {
          showToast('Tipo de novedad actualizado', 'success');
          setIsModalOpen(false);
        } else {
          showToast('No se pudo actualizar el tipo de novedad.', 'error');
        }
      } else {
        const derivedCode = (code.trim() || name.trim())
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 30);

        const ok = await addCatalogItem({
          code: derivedCode,
          name: name.trim(),
          shortCode: shortCode.trim().toUpperCase().slice(0, 8),
          baseStatus,
          color,
          requiresReason,
          requiresDocument,
          countsAsAbsence,
          allowsPeriod,
          requiresAuthorization,
          requiresSchedule,
          active: true,
          sortOrder,
        });
        if (ok) {
          showToast('Tipo de novedad creado', 'success');
          setIsModalOpen(false);
        } else {
          showToast('No se pudo crear el tipo de novedad.', 'error');
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-2xl font-black dark:text-white">Catálogo Oficial de Asistencia y Novedades</h2>
          <p className="text-sm text-slate-500">
            Fuente única centralizada (AS, AC, LIB, LIC, P, PP, PE, VAC, AT, PC) compartida por Calendario, Gantt, Importador IA, Informes y Exportaciones.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={showHistorical ? 'primary' : 'secondary'}
            onClick={() => setShowHistorical(v => !v)}
          >
            {showHistorical ? 'Ocultar variantes históricas' : 'Ver variantes históricas'}
          </Button>
          {isAdmin && <Button icon="plus" onClick={openCreate}>Nueva novedad</Button>}
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100/90 dark:bg-gray-900 uppercase font-bold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-gray-700">
              <tr>
                <th className="p-3">Código</th>
                <th className="p-3">Nombre Oficial</th>
                <th className="p-3">Categoría Funcional</th>
                <th className="p-3">Reglas y Variantes Históricas</th>
                <th className="p-3 text-center">Estado</th>
                <th className="p-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
              {visibleCatalog.map(item => {
                const isOfficial = OFFICIAL_CODE_SET.has(item.code.toUpperCase());
                const variants = HISTORICAL_VARIANTS_INFO[item.code.toUpperCase()] ?? [];
                return (
                  <tr key={item.id} className={!item.active ? 'opacity-60 bg-slate-50/50 dark:bg-gray-900/30' : ''}>
                    <td className="p-3">
                      <span
                        className="inline-flex items-center justify-center min-w-[44px] px-2 py-1 rounded-lg font-black text-white shadow-xs"
                        style={{ backgroundColor: item.color }}
                      >
                        {item.shortCode}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="font-bold dark:text-white flex flex-wrap items-center gap-1.5">
                        <span>{item.name}</span>
                        {isOfficial && <Badge className="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200">Oficial</Badge>}
                        {item.isHistorical && <Badge className="bg-slate-200 text-slate-700">Variante histórica</Badge>}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 mt-0.5">{item.code}</div>
                    </td>
                    <td className="p-3 dark:text-gray-300">
                      <div className="font-semibold">{item.category ?? (BASE_LABELS[item.baseStatus] ?? item.baseStatus)}</div>
                      {item.statisticalTreatment && (
                        <div className="text-[10px] font-mono text-slate-400">{item.statisticalTreatment}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-1">
                        {item.countsAsAbsence ? (
                          <Badge className="bg-red-100 text-red-700">Cuenta inasistencia</Badge>
                        ) : (
                          <Badge className="bg-emerald-100 text-emerald-700">No es inasistencia</Badge>
                        )}
                        {item.requiresReason && <Badge className="bg-amber-100 text-amber-800">Motivo</Badge>}
                        {item.requiresDocument && <Badge className="bg-pink-100 text-pink-700">Documento</Badge>}
                        {item.allowsPeriod && <Badge className="bg-blue-100 text-blue-700">Período</Badge>}
                        {item.requiresAuthorization && <Badge className="bg-purple-100 text-purple-700">Autorización</Badge>}
                        {item.requiresSchedule && <Badge className="bg-orange-100 text-orange-700">Horario</Badge>}
                        {variants.length > 0 && (
                          <Badge className="bg-slate-100 text-slate-600 dark:bg-gray-700 dark:text-gray-200">
                            Normaliza: {variants.join(', ')}
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-center">
                      <Badge className={item.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                        {item.active ? 'Activo' : 'Inactivo'}
                      </Badge>
                    </td>
                    <td className="p-3 text-right space-x-2 whitespace-nowrap">
                      {isAdmin ? (
                        <>
                          <Button size="sm" variant="secondary" disabled={Boolean(togglingId)} onClick={() => openEdit(item)}>Editar</Button>
                          <Button
                            size="sm"
                            variant={item.active ? 'danger' : 'soft'}
                            isLoading={togglingId === item.id}
                            disabled={Boolean(togglingId) || ((item.code === 'PRESENT' || item.code === 'P') && item.active)}
                            onClick={async () => {
                              setTogglingId(item.id);
                              try {
                                const ok = await toggleCatalogItem(item.id);
                                showToast(
                                  ok ? (item.active ? 'Desactivado' : 'Activado') : 'No se pudo cambiar el estado',
                                  ok ? 'success' : 'error'
                                );
                              } finally {
                                setTogglingId(null);
                              }
                            }}
                          >
                            {item.active ? 'Desactivar' : 'Activar'}
                          </Button>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400">Solo lectura</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <BaseModal
        isOpen={isModalOpen}
        onClose={() => { if (!saving) setIsModalOpen(false); }}
        title={editing ? `Editar novedad: ${editing.name}` : 'Crear tipo de novedad'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {editingIsOfficial && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
              Código oficial ({editing?.code}): su clasificación estadística e integridad histórica están protegidas y no pueden alterarse.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Nombre visible"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ej. Permiso sindical"
              required
            />
            <Input
              label="Sigla visual (Carta Gantt)"
              value={shortCode}
              onChange={e => setShortCode(e.target.value.toUpperCase().slice(0, 8))}
              placeholder="Ej. SIN"
              maxLength={8}
              required
            />
          </div>

          {!editing && (
            <Input
              label="Código técnico (opcional, auto-generado)"
              value={code}
              onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_/]/g, ''))}
              placeholder="Ej. UNION_PERMIT"
            />
          )}

          <div>
            <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Clasificación estadística (KPI)</label>
            <select
              value={baseStatus}
              disabled={editingIsOfficial}
              onChange={e => setBaseStatus(e.target.value as AttendanceStatus)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm disabled:opacity-60"
            >
              {(Object.keys(BASE_LABELS) as AttendanceStatus[]).map(st => (
                <option key={st} value={st}>{BASE_LABELS[st]}</option>
              ))}
            </select>
          </div>

          <div>
            <span className="text-xs font-bold text-slate-500 uppercase mb-2 block">Color identificador</span>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PRESETS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-7 h-7 rounded-lg border-2 ${color === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'}`}
                  style={{ backgroundColor: c }}
                  aria-label={`Color ${c}`}
                />
              ))}
              <input
                type="color"
                value={color}
                onChange={e => setColor(e.target.value)}
                className="w-9 h-8 rounded border border-slate-200 cursor-pointer"
                aria-label="Color personalizado"
              />
              <span className="ml-2 px-2.5 py-1 rounded-lg text-xs font-black text-white" style={{ backgroundColor: color }}>
                {shortCode || 'COD'} · {name || 'Vista previa'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs">
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 cursor-pointer">
              <input type="checkbox" checked={requiresReason} onChange={e => setRequiresReason(e.target.checked)} />
              Requiere motivo
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 cursor-pointer">
              <input type="checkbox" checked={requiresDocument} onChange={e => setRequiresDocument(e.target.checked)} />
              Requiere documento
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 cursor-pointer">
              <input
                type="checkbox"
                checked={countsAsAbsence}
                disabled={editingIsOfficial}
                onChange={e => setCountsAsAbsence(e.target.checked)}
              />
              Cuenta como ausencia
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 cursor-pointer">
              <input type="checkbox" checked={allowsPeriod} onChange={e => setAllowsPeriod(e.target.checked)} />
              Permite período
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 cursor-pointer">
              <input type="checkbox" checked={requiresAuthorization} onChange={e => setRequiresAuthorization(e.target.checked)} />
              Requiere autorización
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-gray-900/40 cursor-pointer">
              <input type="checkbox" checked={requiresSchedule} onChange={e => setRequiresSchedule(e.target.checked)} />
              Requiere horario
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={saving} onClick={() => setIsModalOpen(false)}>Cancelar</Button>
            <Button type="submit" isLoading={saving} icon="check">Guardar novedad</Button>
          </div>
        </form>
      </BaseModal>
    </div>
  );
};
