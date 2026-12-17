import React, { useMemo, useState } from 'react';
import { Badge, BaseModal, Button, ConfirmationModal, Icon } from '../../components/common/UiComponents';
import { useApp } from '../../context/AppContext';
import { getSelectableCatalogItems } from '../../domain/attendanceCatalog';
import { formatDateKey } from '../../utils/dateUtils';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { getSectionColor } from '../../utils/sectionColors';
import type { SupportedSourceType } from './fileExtractors';
import {
  type ImportClassification,
  type SmartImportRow,
  revalidateSmartRows,
} from './outlookAiParser';

export interface AiEngineMeta {
  engine: 'subq' | 'local';
  model?: string;
  latencyMs?: number;
  promptChars?: number;
  cached?: boolean;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  rawJson?: unknown;
}

interface OutlookAiPreviewProps {
  sourceType: SupportedSourceType;
  sourceName: string;
  rawText: string;
  initialRows: SmartImportRow[];
  detectedSection?: string;
  dominantPeriod?: { year: number; month: number };
  aiEngineMeta?: AiEngineMeta;
  onCancel: () => void;
  onCommitted: (summary: { accepted: number; rejected: number; createdWorkers: number; unimportedCount: number }) => void;
  onSaveUnimported: (rows: SmartImportRow[]) => void;
  onSwitchToTabular?: () => void;
}

const CLASSIFICATION_META: Record<ImportClassification, { label: string; badgeClass: string }> = {
  VALID: { label: 'Válido', badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' },
  NEW: { label: 'Nuevo', badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300' },
  DUPLICATE: { label: 'Duplicado', badgeClass: 'bg-slate-200 text-slate-700 dark:bg-gray-700 dark:text-gray-200' },
  CONFLICT: { label: 'Conflicto', badgeClass: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300' },
  INCOMPLETE: { label: 'Incompleto', badgeClass: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300' },
  REQUIRES_REVIEW: { label: 'Requiere revisión', badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300' },
};

export const OutlookAiPreview: React.FC<OutlookAiPreviewProps> = ({
  sourceType,
  sourceName,
  rawText,
  initialRows,
  detectedSection,
  dominantPeriod,
  aiEngineMeta,
  onCancel,
  onCommitted,
  onSaveUnimported,
  onSwitchToTabular,
}) => {
  const { workers, attendance, sections, sectionItems, catalog, planning, commitSmartImport } = useApp();
  const [rows, setRows] = useState<SmartImportRow[]>(initialRows);
  const [sectionOverride, setSectionOverride] = useState(detectedSection ?? '');
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<'ALL' | ImportClassification>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const [bulkWorkerId, setBulkWorkerId] = useState('');
  const [bulkRut, setBulkRut] = useState('');
  const [bulkSection, setBulkSection] = useState('');
  const [bulkDateKey, setBulkDateKey] = useState('');
  const [bulkTypeCode, setBulkTypeCode] = useState('');
  const [bulkComment, setBulkComment] = useState('');

  const revalidated = useMemo(
    () => revalidateSmartRows(rows, workers, attendance, catalog, planning),
    [rows, workers, attendance, catalog, planning]
  );

  const activeCatalog = useMemo(() => getSelectableCatalogItems(catalog), [catalog]);

  const updateRow = (id: string, patch: Partial<SmartImportRow>) => {
    setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch, modified: true } : r)));
  };

  const applySuggestion = (row: SmartImportRow) => {
    const nextPatch: Partial<SmartImportRow> = {};
    if (row.suggestions.workerId) nextPatch.workerId = row.suggestions.workerId;
    if (row.suggestions.workerName) nextPatch.workerName = row.suggestions.workerName;
    if (row.suggestions.rut) nextPatch.rut = row.suggestions.rut;
    if (row.suggestions.dateKey) nextPatch.dateKey = row.suggestions.dateKey;
    if (row.suggestions.section) nextPatch.section = row.suggestions.section;
    if (row.suggestions.typeCode) nextPatch.typeCode = row.suggestions.typeCode;
    updateRow(row.id, { ...nextPatch, accepted: true });
  };

  const applyAllAiSuggestions = () => {
    setRows(prev =>
      prev.map(r => {
        const hasSuggestion = Boolean(
          r.suggestions.rut || r.suggestions.dateKey || r.suggestions.workerId || r.suggestions.section
        );
        if (!hasSuggestion) return r;
        return {
          ...r,
          workerId: r.suggestions.workerId ?? r.workerId,
          workerName: r.suggestions.workerName ?? r.workerName,
          rut: r.suggestions.rut ?? r.rut,
          dateKey: r.suggestions.dateKey ?? r.dateKey,
          section: r.suggestions.section ?? r.section,
          modified: true,
        };
      })
    );
  };

  const approveValidOnly = () => {
    setRows(prev =>
      prev.map(r => {
        const cur = revalidated.rows.find(x => x.id === r.id) ?? r;
        return { ...r, accepted: cur.classification === 'VALID' };
      })
    );
  };

  const enableAllNewWorkers = () => {
    setRows(prev =>
      prev.map(r => {
        const cur = revalidated.rows.find(x => x.id === r.id) ?? r;
        if (cur.classification === 'NEW') {
          return { ...r, createNewWorker: true, accepted: true, modified: true };
        }
        return r;
      })
    );
  };

  const readyRows = useMemo(() => {
    return revalidated.rows.filter(r => {
      if (!r.accepted) return false;
      if (r.classification === 'INCOMPLETE') return false;
      if (r.classification === 'NEW' && (!r.createNewWorker || getRutError(r.rut) || r.workerName.trim().length < 4)) {
        return false;
      }
      return Boolean(r.workerId || (r.createNewWorker && !getRutError(r.rut))) && Boolean(r.dateKey);
    });
  }, [revalidated.rows]);

  const newWorkersToCreate = useMemo(() => {
    const map = new Map<string, Omit<typeof workers[number], 'id'>>();
    const existingRuts = new Set(workers.map(w => cleanRut(w.rut)));
    for (const r of readyRows) {
      if (!r.workerId && r.createNewWorker) {
        const cr = cleanRut(r.rut);
        if (!cr || existingRuts.has(cr) || map.has(cr) || getRutError(r.rut)) continue;
        map.set(cr, {
          rut: formatRut(r.rut),
          name: r.workerName.trim(),
          section: sectionOverride.trim() || detectedSection || sections[0] || 'Sin Sección',
          department: r.department?.trim() || '',
          jobTitle: 'Importado',
          hireDate: formatDateKey(new Date()),
          shift: 'Mañana',
          active: true,
        });
      }
    }
    return [...map.values()];
  }, [readyRows, workers, detectedSection, sectionOverride, sections]);

  const handleConfirmImport = async () => {
    setErrorMsg(null);
    setIsCommitting(true);
    try {
      const rejectedRows = revalidated.rows.filter(r => !readyRows.some(ok => ok.id === r.id));
      const modifiedCount = revalidated.rows.filter(r => r.modified).length;

      const batch = await commitSmartImport({
        sourceType,
        sourceName,
        rawExcerpt: rawText.slice(0, 4000),
        rejectedCount: rejectedRows.length,
        modifiedCount,
        newWorkers: newWorkersToCreate,
        records: readyRows.map(r => ({
          workerId: r.workerId,
          workerRut: r.workerId ? undefined : formatRut(r.rut),
          dateKey: r.dateKey,
          status: r.status,
          typeCode: r.typeCode,
          section: r.section,
          scheduleCode: r.scheduleCode,
          rotatingShiftCode: r.shiftCode,
          reason: r.reason || undefined,
          comment: r.comment || undefined,
          documentRef: r.documentRef || undefined,
        })),
      });

      if (!batch) {
        setErrorMsg('No se pudo confirmar la importación transaccional. Verifica los datos e intenta nuevamente.');
        return;
      }

      if (rejectedRows.length > 0) {
        onSaveUnimported(rejectedRows);
      }

      setConfirmOpen(false);
      onCommitted({
        accepted: batch.acceptedCount,
        rejected: rejectedRows.length,
        createdWorkers: batch.createdWorkersCount,
        unimportedCount: rejectedRows.length,
      });
    } finally {
      setIsCommitting(false);
    }
  };

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return revalidated.rows.filter(r => {
      if (filter !== 'ALL' && r.classification !== filter) return false;
      if (!q) return true;
      return (
        r.workerName.toLowerCase().includes(q) ||
        r.rut.toLowerCase().includes(q) ||
        r.section.toLowerCase().includes(q) ||
        r.dateKey.includes(q) ||
        r.typeCode.toLowerCase().includes(q) ||
        r.comment.toLowerCase().includes(q)
      );
    });
  }, [revalidated.rows, filter, search]);

  const pageSize = 50;
  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedVisibleRows = useMemo(
    () => visibleRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [visibleRows, safePage]
  );

  const selectedVisibleCount = useMemo(
    () => visibleRows.filter(r => selectedRowIds.has(r.id)).length,
    [visibleRows, selectedRowIds]
  );
  const allPageSelected = pagedVisibleRows.length > 0 && pagedVisibleRows.every(r => selectedRowIds.has(r.id));

  const toggleRowSelect = (id: string) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePageSelect = (checked: boolean) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      for (const r of pagedVisibleRows) {
        if (checked) next.add(r.id);
        else next.delete(r.id);
      }
      return next;
    });
  };

  const applyBatchEditToSelected = () => {
    if (selectedRowIds.size === 0) return;
    const chosenWorker = bulkWorkerId ? workers.find(w => w.id === bulkWorkerId) : undefined;
    setRows(prev =>
      prev.map(r => {
        if (!selectedRowIds.has(r.id)) return r;
        const patch: Partial<SmartImportRow> = { modified: true };
        if (chosenWorker) {
          patch.workerId = chosenWorker.id;
          patch.workerName = chosenWorker.name;
          patch.rut = chosenWorker.rut;
          patch.section = bulkSection || chosenWorker.section;
          patch.createNewWorker = false;
        } else {
          if (bulkRut.trim()) patch.rut = bulkRut.trim();
          if (bulkSection) patch.section = bulkSection;
        }
        if (bulkDateKey) patch.dateKey = bulkDateKey;
        if (bulkTypeCode) patch.typeCode = bulkTypeCode;
        if (bulkComment.trim()) patch.comment = bulkComment.trim();
        return { ...r, ...patch };
      })
    );
    setBulkWorkerId('');
    setBulkRut('');
    setBulkSection('');
    setBulkDateKey('');
    setBulkTypeCode('');
    setBulkComment('');
  };

  const batchSetAccepted = (accepted: boolean) => {
    if (selectedRowIds.size === 0) return;
    setRows(prev => prev.map(r => (selectedRowIds.has(r.id) ? { ...r, accepted, modified: true } : r)));
  };

  const batchEnableNewWorkersSelected = () => {
    if (selectedRowIds.size === 0) return;
    setRows(prev =>
      prev.map(r => {
        if (!selectedRowIds.has(r.id)) return r;
        if (r.workerId || getRutError(r.rut)) return r;
        return { ...r, createNewWorker: true, accepted: true, modified: true };
      })
    );
  };

  const batchDeleteSelected = () => {
    if (selectedRowIds.size === 0) return;
    setRows(prev => prev.filter(r => !selectedRowIds.has(r.id)));
    setSelectedRowIds(new Set());
  };

  const conflictCount = useMemo(
    () => readyRows.filter(r => r.classification === 'CONFLICT').length,
    [readyRows]
  );

  return (
    <div className="flex flex-col gap-4 h-full min-h-0">
      <ConfirmationModal
        isOpen={confirmOpen}
        title="Confirmar importación transaccional"
        message={`Se importarán ${readyRows.length} registro(s) de asistencia (${newWorkersToCreate.length} trabajador(es) nuevo(s)) en una transacción segura con rollback disponible.${conflictCount > 0 ? ` Atención: ${conflictCount} conflicto(s) aceptado(s) sobrescribirán marcas previas en la base de datos.` : ''} ${revalidated.rows.length - readyRows.length} fila(s) no seleccionadas o pendientes se conservarán para revisión.`}
        confirmText="Importar definitivamente"
        cancelText="Seguir editando"
        type={conflictCount > 0 ? 'warning' : 'info'}
        isLoading={isCommitting}
        onConfirm={() => void handleConfirmImport()}
        onCancel={() => { if (!isCommitting) setConfirmOpen(false); }}
      />

      <ConfirmationModal
        isOpen={confirmDeleteSelected}
        title="Quitar filas de la vista previa"
        message={`¿Deseas quitar ${selectedRowIds.size} fila(s) seleccionada(s) de esta previsualización? No afecta los datos guardados en la base de datos hasta confirmar la importación.`}
        confirmText="Sí, quitar filas"
        cancelText="Cancelar"
        type="warning"
        onConfirm={() => {
          batchDeleteSelected();
          setConfirmDeleteSelected(false);
        }}
        onCancel={() => setConfirmDeleteSelected(false)}
      />

      <BaseModal
        isOpen={jsonModalOpen}
        onClose={() => {
          setCopiedMsg(null);
          setJsonModalOpen(false);
        }}
        title={`JSON estructurado — ${aiEngineMeta?.engine === 'subq' ? `SubQ ${aiEngineMeta.model ?? 'subq-savant-1.4'}` : 'Motor estructural local'}`}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const jsonPayload = JSON.stringify(aiEngineMeta?.rawJson ?? revalidated.rows, null, 2);
                if (!navigator.clipboard?.writeText) {
                  setCopiedMsg('Portapapeles no disponible en este contexto.');
                  return;
                }
                void navigator.clipboard.writeText(jsonPayload)
                  .then(() => setCopiedMsg('JSON copiado al portapapeles.'))
                  .catch(() => setCopiedMsg('No se pudo copiar al portapapeles.'));
              }}
            >
              Copiar JSON
            </Button>
            {copiedMsg && (
              <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 self-center">
                {copiedMsg}
              </span>
            )}
            <Button size="sm" onClick={() => { setCopiedMsg(null); setJsonModalOpen(false); }}>Cerrar</Button>
          </div>
        }
      >
        <pre className="max-h-96 overflow-auto p-3 rounded-xl bg-slate-900 text-emerald-300 text-[11px] font-mono leading-relaxed">
          {JSON.stringify(aiEngineMeta?.rawJson ?? { rows: revalidated.rows }, null, 2)}
        </pre>
      </BaseModal>

      <datalist id="ai-sections-list">
        {sections.map(s => <option key={s} value={s} />)}
      </datalist>

      {/* Cabecera e indicadores IA */}
      <div className="surface-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-black text-slate-900 dark:text-white">Previsualización inteligente — {sourceName}</h2>
              {aiEngineMeta?.engine === 'subq' ? (
                <Badge tone="success">
                  SubQ {aiEngineMeta.model ?? 'subq-savant-1.4'}
                  {aiEngineMeta.latencyMs != null ? ` · ${aiEngineMeta.latencyMs} ms` : ''}
                  {aiEngineMeta.usage?.totalTokens ? ` · ${aiEngineMeta.usage.totalTokens} tok` : ''}
                  {aiEngineMeta.cached ? ' · Caché' : ''}
                </Badge>
              ) : (
                <Badge tone="warning">
                  Validación estructural local
                </Badge>
              )}
              <Badge tone={sectionOverride ? 'info' : 'warning'}>
                {sectionOverride ? `Origen: ${sectionOverride}` : 'Origen no identificado'}
              </Badge>
              <label className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                Corregir origen
                <select
                  aria-label="Corregir sección de origen"
                  value={sectionOverride}
                  onChange={e => setSectionOverride(e.target.value)}
                  className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px]"
                >
                  <option value="">Sin sección</option>
                  {Array.from(new Set([...(detectedSection ? [detectedSection] : []), ...sections])).map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              {dominantPeriod && (
                <Badge tone="neutral">
                  Período: {dominantPeriod.year}-{String(dominantPeriod.month).padStart(2, '0')}
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Revisa fechas, RUT, nombres, motivos y conflictos contra la base de datos. Nada se guarda sin tu confirmación.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onSwitchToTabular && (
              <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={onSwitchToTabular}>
                Editor tabular clásico
              </Button>
            )}
            <Button size="sm" variant="secondary" className="whitespace-nowrap" icon="file" onClick={() => setJsonModalOpen(true)}>
              Ver JSON
            </Button>
            <Button size="sm" variant="soft" className="whitespace-nowrap" onClick={applyAllAiSuggestions}>Aplicar sugerencias IA</Button>
            {revalidated.summary.NEW > 0 && (
              <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={enableAllNewWorkers}>
                Habilitar crear nuevos ({revalidated.summary.NEW})
              </Button>
            )}
            <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={approveValidOnly}>Solo válidos</Button>
          </div>
        </div>

        {/* Clasificación */}
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => { setFilter('ALL'); setPage(1); }}
              className={`px-3 py-1 rounded-full text-xs font-bold border ${filter === 'ALL' ? 'bg-slate-800 text-white border-slate-800 dark:bg-white dark:text-slate-900' : 'border-slate-300 text-slate-700 dark:border-gray-600 dark:text-gray-200'}`}
            >
              Todos ({revalidated.rows.length})
            </button>
            {(Object.keys(CLASSIFICATION_META) as ImportClassification[]).map(cls => (
              <button
                key={cls}
                type="button"
                onClick={() => { setFilter(cls); setPage(1); }}
                className={`px-3 py-1 rounded-full text-xs font-bold border ${filter === cls ? 'ring-2 ring-indigo-500 ' + CLASSIFICATION_META[cls].badgeClass : CLASSIFICATION_META[cls].badgeClass + ' border-transparent opacity-85 hover:opacity-100'}`}
              >
                {CLASSIFICATION_META[cls].label} ({revalidated.summary[cls]})
              </button>
            ))}
          </div>

          <input
            type="text"
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            placeholder="Filtrar trabajador, RUT o fecha..."
            className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white placeholder-slate-400 text-xs w-60"
          />
        </div>

        {/* Barra de edición por lotes con checkboxes */}
        <div className="divider-fade" />
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50/90 dark:bg-gray-900/60 border border-slate-200/80 dark:border-gray-700/80 px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <span>Lote ({selectedRowIds.size} sel.{selectedVisibleCount !== selectedRowIds.size ? `, ${selectedVisibleCount} en filtro` : ''}):</span>
            <button
              type="button"
              onClick={() => setSelectedRowIds(new Set(visibleRows.map(r => r.id)))}
              className="px-2 py-0.5 rounded-md bg-white dark:bg-gray-800 border border-slate-300 dark:border-gray-600 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400"
            >
              Sel. filtro ({visibleRows.length})
            </button>
            {selectedRowIds.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedRowIds(new Set())}
                className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-red-600"
              >
                Limpiar sel.
              </button>
            )}
          </div>

          {selectedRowIds.size > 0 && (
            <>
              <select
                aria-label="Asignar trabajador al lote"
                value={bulkWorkerId}
                onChange={e => setBulkWorkerId(e.target.value)}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px]"
              >
                <option value="">Trabajador (mantener)</option>
                {workers.map(w => (
                  <option key={w.id} value={w.id}>{w.name} ({w.rut})</option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Corregir RUT al lote"
                value={bulkRut}
                onChange={e => setBulkRut(e.target.value)}
                placeholder="RUT lote..."
                className="w-28 px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px] font-mono"
              />
              <select
                aria-label="Cambiar sección al lote"
                value={bulkSection}
                onChange={e => setBulkSection(e.target.value)}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px]"
              >
                <option value="">Sección...</option>
                {sections.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Cambiar fecha al lote"
                value={bulkDateKey}
                onChange={e => setBulkDateKey(e.target.value)}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px]"
              />
              <select
                aria-label="Cambiar código al lote"
                value={bulkTypeCode}
                onChange={e => setBulkTypeCode(e.target.value)}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px] font-bold"
              >
                <option value="">Código...</option>
                {activeCatalog.map(c => (
                  <option key={c.code} value={c.code}>{c.shortCode} - {c.name}</option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Observación al lote"
                value={bulkComment}
                onChange={e => setBulkComment(e.target.value)}
                placeholder="Obs. lote..."
                className="w-32 px-2 py-1 rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-800 dark:text-white text-[11px]"
              />
              <Button size="sm" onClick={applyBatchEditToSelected} icon="check">Aplicar cambios</Button>
              <Button size="sm" variant="secondary" onClick={() => batchSetAccepted(true)}>Incluir</Button>
              <Button size="sm" variant="secondary" onClick={() => batchSetAccepted(false)}>Excluir</Button>
              <Button size="sm" variant="soft" onClick={batchEnableNewWorkersSelected}>+ Crear trab. sel.</Button>
              <Button size="sm" variant="danger" onClick={() => setConfirmDeleteSelected(true)}>Eliminar sel.</Button>
            </>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Tabla editable */}
      <div className="flex-1 min-h-0 overflow-auto rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-xs">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-slate-100/90 dark:bg-gray-900 uppercase font-bold text-slate-700 dark:text-slate-200 sticky top-0 z-10 border-b border-slate-200 dark:border-gray-700">
            <tr>
              <th className="p-2.5 text-center w-10">
                <input
                  type="checkbox"
                  checked={allPageSelected}
                  onChange={e => togglePageSelect(e.target.checked)}
                  aria-label="Seleccionar filas visibles para edición masiva"
                  className="w-4 h-4 accent-[#0c4a6e] rounded"
                />
              </th>
              <th className="p-2.5 text-center">Importar</th>
              <th className="p-2.5">Trabajador</th>
              <th className="p-2.5">RUT</th>
              <th className="p-2.5">Sección</th>
              <th className="p-2.5">Fecha</th>
              <th className="p-2.5">Tipo novedad</th>
              <th className="p-2.5">Motivo</th>
              <th className="p-2.5">Observaciones / Doc.</th>
              <th className="p-2.5">Validación IA</th>
              <th className="p-2.5">Acción propuesta</th>
            </tr>
          </thead>
          <tbody>
            {pagedVisibleRows.map(row => {
              const meta = CLASSIFICATION_META[row.classification];
              const isSelected = selectedRowIds.has(row.id);
              return (
                <tr
                  key={row.id}
                  className={`border-b border-slate-200/60 dark:border-gray-700/60 transition-colors ${isSelected ? 'bg-sky-50/70 dark:bg-sky-900/20' : ''} ${!row.accepted ? 'opacity-70 bg-slate-50/40 dark:bg-gray-900/20' : ''}`}
                >
                  <td className="p-2 text-center">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleRowSelect(row.id)}
                      aria-label={`Seleccionar fila ${row.workerName} ${row.dateKey}`}
                      className="w-4 h-4 accent-[#0c4a6e] rounded"
                    />
                  </td>
                  <td className="p-2 text-center">
                    <input
                      type="checkbox"
                      checked={row.accepted}
                      onChange={e => updateRow(row.id, { accepted: e.target.checked })}
                      aria-label={`Aceptar fila ${row.workerName}`}
                      className="w-4 h-4 accent-indigo-600 rounded"
                    />
                  </td>
                  <td className="p-2 min-w-[175px]">
                    <select
                      value={row.workerId ?? ''}
                      onChange={e => {
                        const chosen = workers.find(w => w.id === e.target.value);
                        if (chosen) {
                          updateRow(row.id, {
                            workerId: chosen.id,
                            workerName: chosen.name,
                            rut: chosen.rut,
                            section: chosen.section,
                            createNewWorker: false,
                          });
                        } else {
                          updateRow(row.id, { workerId: undefined });
                        }
                      }}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white mb-1"
                    >
                      <option value="">{row.workerId ? '— Desvincular —' : '— Trabajador nuevo / Sin vínculo —'}</option>
                      {workers.map(w => (
                        <option key={w.id} value={w.id}>{w.name} ({w.rut})</option>
                      ))}
                    </select>
                    {!row.workerId && (
                      <input
                        type="text"
                        value={row.workerName}
                        onChange={e => updateRow(row.id, { workerName: e.target.value })}
                        placeholder="Nombre nuevo trabajador"
                        className="w-full px-2 py-1 rounded border border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-gray-900 dark:text-white"
                      />
                    )}
                  </td>
                  <td className="p-2 min-w-[130px]">
                    <input
                      type="text"
                      value={row.rut}
                      onChange={e => updateRow(row.id, { rut: e.target.value, workerId: undefined })}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-mono dark:text-white"
                    />
                    {row.suggestions.rut && row.suggestions.rut !== row.rut && (
                      <button
                        type="button"
                        onClick={() => applySuggestion(row)}
                        className="mt-1 text-[10px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline block"
                      >
                        Sugerencia: {row.suggestions.rut}
                      </button>
                    )}
                  </td>
                  <td className="p-2 min-w-[130px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: getSectionColor(row.section, sectionItems) }}
                      />
                      <input
                        type="text"
                        list="ai-sections-list"
                        value={row.section}
                        onChange={e => updateRow(row.id, { section: e.target.value })}
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                      />
                    </div>
                  </td>
                  <td className="p-2 min-w-[140px]">
                    <input
                      type="date"
                      value={row.dateKey}
                      onChange={e => updateRow(row.id, { dateKey: e.target.value })}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                    />
                    {row.suggestions.dateKey && row.suggestions.dateKey !== row.dateKey && (
                      <button
                        type="button"
                        onClick={() => updateRow(row.id, { dateKey: row.suggestions.dateKey! })}
                        className="mt-1 text-[10px] font-bold text-amber-600 dark:text-amber-300 hover:underline block"
                      >
                        ¿Quizás {row.suggestions.dateKey}?
                      </button>
                    )}
                  </td>
                  <td className="p-2 min-w-[165px]">
                    <select
                      value={row.typeCode}
                      onChange={e => {
                        const cat = activeCatalog.find(c => c.code === e.target.value) ?? catalog.find(c => c.code === e.target.value);
                        updateRow(row.id, {
                          typeCode: e.target.value,
                          status: cat?.baseStatus ?? row.status,
                        });
                      }}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                    >
                      {activeCatalog.map(c => (
                        <option key={c.code} value={c.code}>[{c.shortCode}] {c.name}</option>
                      ))}
                    </select>
                    {row.originalCode && (
                      <div className="text-[10px] font-mono text-indigo-600 dark:text-indigo-300 mt-0.5">
                        Orig: {row.originalCode} → {row.typeCode}
                      </div>
                    )}
                  </td>
                  <td className="p-2 min-w-[140px]">
                    <input
                      type="text"
                      value={row.reason}
                      onChange={e => updateRow(row.id, { reason: e.target.value })}
                      placeholder="Motivo"
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                    />
                  </td>
                  <td className="p-2 min-w-[175px] space-y-1">
                    <input
                      type="text"
                      value={row.comment}
                      onChange={e => updateRow(row.id, { comment: e.target.value })}
                      placeholder="Observaciones"
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={row.documentRef}
                      onChange={e => updateRow(row.id, { documentRef: e.target.value })}
                      placeholder="Doc. justificativo (ej. IST)"
                      className="w-full px-2 py-1 rounded border border-slate-100 dark:border-gray-700 bg-slate-50 dark:bg-gray-900 text-[11px] dark:text-gray-300"
                    />
                  </td>
                  <td className="p-2 min-w-[190px]">
                    <Badge className={meta.badgeClass}>{meta.label}</Badge>
                    {row.issues.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-[10px] text-slate-600 dark:text-gray-300">
                        {row.issues.slice(0, 3).map((iss, idx) => <li key={idx}>• {iss}</li>)}
                      </ul>
                    )}
                    {row.existingConflict && (
                      <div className="mt-1 text-[10px] font-semibold text-orange-700 dark:text-orange-300">
                        BD actual: {row.existingConflict.typeCode ?? row.existingConflict.status}
                        {row.existingConflict.comment ? ` (${row.existingConflict.comment})` : ''}
                      </div>
                    )}
                  </td>
                  <td className="p-2 min-w-[155px]">
                    <div className="font-semibold text-slate-700 dark:text-gray-200">{row.proposedAction}</div>
                    {!row.workerId && !getRutError(row.rut) && (
                      <label className="mt-1 flex items-center gap-1.5 text-[11px] text-sky-700 dark:text-sky-300 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={row.createNewWorker}
                          onChange={e => updateRow(row.id, { createNewWorker: e.target.checked, accepted: e.target.checked })}
                          className="accent-sky-600"
                        />
                        Crear trabajador nuevo
                      </label>
                    )}
                    {(row.suggestions.rut || row.suggestions.dateKey || row.suggestions.workerId) && (
                      <button
                        type="button"
                        onClick={() => applySuggestion(row)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline"
                      >
                        <Icon name="check" className="w-3 h-3" /> Aplicar corrección IA
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {totalPages > 1 && (
              <tr>
                <td colSpan={11} className="p-2.5 bg-slate-50/70 dark:bg-gray-900/40">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                    <span>
                      Mostrando {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, visibleRows.length)} de {visibleRows.length} registros (Página {safePage} de {totalPages})
                    </span>
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Anterior</Button>
                      <Button size="sm" variant="secondary" disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>Siguiente</Button>
                    </div>
                  </div>
                </td>
              </tr>
            )}
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={11} className="p-10 text-center text-slate-500 dark:text-slate-400">No hay registros en este filtro.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pie de acciones */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="text-xs text-slate-600 dark:text-gray-300">
          Seleccionados para importar: <strong className="text-indigo-600 dark:text-indigo-300">{readyRows.length}</strong> registro(s)
          {newWorkersToCreate.length > 0 && ` · Se crearán ${newWorkersToCreate.length} trabajador(es) nuevo(s)`}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={isCommitting}>Cancelar operación</Button>
          <Button
            onClick={() => setConfirmOpen(true)}
            disabled={readyRows.length === 0 || isCommitting}
            isLoading={isCommitting}
            icon="check"
          >
            Confirmar e importar ({readyRows.length})
          </Button>
        </div>
      </div>
    </div>
  );
};
