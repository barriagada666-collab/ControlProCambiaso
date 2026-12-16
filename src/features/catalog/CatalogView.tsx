import React, { useState } from 'react';
import { Badge, BaseModal, Button, Card, Input, Toast } from '../../components/common/UiComponents';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../hooks/useToast';
import { AttendanceCatalogItem, AttendanceStatus } from '../../types/domain';

const COLOR_PRESETS = [
  '#10b981', '#ef4444', '#f59e0b', '#ec4899', '#a855f7',
  '#3b82f6', '#f97316', '#6366f1', '#0ea5e9', '#14b8a6', '#b91c1c', '#64748b',
];

const BASE_LABELS: Record<AttendanceStatus, string> = {
  [AttendanceStatus.PRESENT]: 'Presente (Computa como asistencia)',
  [AttendanceStatus.LATE]: 'Atraso (Presente fuera de horario)',
  [AttendanceStatus.ABSENT]: 'Inasistencia',
  [AttendanceStatus.LICENSE]: 'Licencia médica',
  [AttendanceStatus.VACATION]: 'Vacaciones',
  [AttendanceStatus.PERMIT]: 'Permiso',
};

export const CatalogView = () => {
  const { catalog, addCatalogItem, updateCatalogItem, toggleCatalogItem } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<AttendanceCatalogItem | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [baseStatus, setBaseStatus] = useState<AttendanceStatus>(AttendanceStatus.PERMIT);
  const [color, setColor] = useState('#0ea5e9');
  const [requiresReason, setRequiresReason] = useState(false);
  const [requiresDocument, setRequiresDocument] = useState(false);
  const [countsAsAbsence, setCountsAsAbsence] = useState(false);
  const [sortOrder, setSortOrder] = useState(150);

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
    setSortOrder(item.sortOrder);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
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
          baseStatus,
          color,
          requiresReason,
          requiresDocument,
          countsAsAbsence,
          sortOrder,
        });
        if (ok) {
          showToast('Tipo de novedad actualizado', 'success');
          setIsModalOpen(false);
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
          active: true,
          sortOrder,
        });
        if (ok) {
          showToast('Tipo de novedad creado', 'success');
          setIsModalOpen(false);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 animate-fadeIn">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-2xl font-black dark:text-white">Catálogo de Novedades y Estados</h2>
          <p className="text-sm text-slate-500">
            Configura los tipos de asistencia, permisos, licencias, sanciones y capacitaciones visibles en el calendario y reportes.
          </p>
        </div>
        <Button icon="plus" onClick={openCreate}>Nueva novedad</Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-gray-900 uppercase font-bold text-slate-500 border-b border-slate-200 dark:border-gray-700">
              <tr>
                <th className="p-3">Indicador</th>
                <th className="p-3">Nombre</th>
                <th className="p-3">Código interno</th>
                <th className="p-3">Categoría KPI</th>
                <th className="p-3">Reglas</th>
                <th className="p-3 text-center">Estado</th>
                <th className="p-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
              {catalog.map(item => (
                <tr key={item.id} className={!item.active ? 'opacity-60 bg-slate-50/50 dark:bg-gray-900/30' : ''}>
                  <td className="p-3">
                    <span
                      className="inline-flex items-center justify-center min-w-[36px] px-2 py-1 rounded-lg font-black text-white shadow-xs"
                      style={{ backgroundColor: item.color }}
                    >
                      {item.shortCode}
                    </span>
                  </td>
                  <td className="p-3 font-bold dark:text-white">
                    {item.name}
                    {item.isSystem && <span className="ml-2 text-[10px] font-normal text-slate-400">(Base)</span>}
                  </td>
                  <td className="p-3 font-mono text-slate-500">{item.code}</td>
                  <td className="p-3 dark:text-gray-300">{BASE_LABELS[item.baseStatus] ?? item.baseStatus}</td>
                  <td className="p-3 space-x-1">
                    {item.requiresReason && <Badge className="bg-amber-100 text-amber-800">Motivo obl.</Badge>}
                    {item.requiresDocument && <Badge className="bg-pink-100 text-pink-700">Doc. obl.</Badge>}
                    {item.countsAsAbsence && <Badge className="bg-red-100 text-red-700">Ausencia</Badge>}
                  </td>
                  <td className="p-3 text-center">
                    <Badge className={item.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                      {item.active ? 'Activo' : 'Inactivo'}
                    </Badge>
                  </td>
                  <td className="p-3 text-right space-x-2">
                    <Button size="sm" variant="secondary" onClick={() => openEdit(item)}>Editar</Button>
                    <Button
                      size="sm"
                      variant={item.active ? 'danger' : 'soft'}
                      disabled={item.code === 'PRESENT' && item.active}
                      onClick={() => void toggleCatalogItem(item.id).then(ok => ok && showToast(item.active ? 'Desactivado' : 'Activado', 'success'))}
                    >
                      {item.active ? 'Desactivar' : 'Activar'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <BaseModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editing ? `Editar novedad: ${editing.name}` : 'Crear tipo de novedad'}
      >
        <form onSubmit={handleSave} className="space-y-4">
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
              onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
              placeholder="Ej. UNION_PERMIT"
            />
          )}

          <div>
            <label className="text-xs font-bold text-slate-500 uppercase mb-1 block">Clasificación estadística (KPI)</label>
            <select
              value={baseStatus}
              onChange={e => setBaseStatus(e.target.value as AttendanceStatus)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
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
              <input type="checkbox" checked={countsAsAbsence} onChange={e => setCountsAsAbsence(e.target.checked)} />
              Cuenta como ausencia
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
            <Button type="submit" isLoading={saving} icon="check">Guardar novedad</Button>
          </div>
        </form>
      </BaseModal>
    </div>
  );
};
