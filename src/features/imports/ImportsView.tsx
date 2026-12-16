import React, { useCallback, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Icon, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG, STATUS_CONFIG } from '../../config/appConfig';
import { useToast } from '../../hooks/useToast';
import { logEvent } from '../../utils/logger';
import { AttendanceStatus, UserRole } from '../../types/domain';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { formatDateKey } from '../../utils/dateUtils';
import {
  extractFileContent,
  type ExtractedAttachment,
  type LoadedSheetMatrix,
  type SupportedSourceType,
} from './fileExtractors';
import {
  AttendanceImportRow,
  ColumnMapping,
  ImportField,
  ImportMode,
  ImportRow,
  NO_COLUMN,
  PeriodHint,
  WorkerImportRow,
  analyzeRows,
  buildImportComment,
  dateColumnsOf,
  guessMapping,
  prepareSheet,
  revalidateRows,
  statusLabel,
  suggestMode,
} from './importParser';
import { buildSmartRowsFromSubq, parseOutlookTextWithAI, type SmartImportRow } from './outlookAiParser';
import { OutlookAiPreview, type AiEngineMeta } from './OutlookAiPreview';

const readAsArrayBuffer = (file: File): Promise<ArrayBuffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });

const escapeCsvCell = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

const EMPTY_MAPPING: ColumnMapping = {
  name: NO_COLUMN,
  rut: NO_COLUMN,
  section: NO_COLUMN,
  jobTitle: NO_COLUMN,
  shift: NO_COLUMN,
  hireDate: NO_COLUMN,
  date: NO_COLUMN,
  status: NO_COLUMN,
  comment: NO_COLUMN,
};

const FIELD_LABELS: Record<ImportField, string> = {
  name: 'Nombre',
  rut: 'RUT',
  section: 'Sección',
  jobTitle: 'Cargo',
  shift: 'Turno',
  hireDate: 'Fecha contrato',
  date: 'Fecha / día',
  status: 'Tipo / estado',
  comment: 'Observación',
};

type LoadedSheet = LoadedSheetMatrix;

interface AiSessionState {
  sourceType: SupportedSourceType;
  sourceName: string;
  rawText: string;
  rows: SmartImportRow[];
  detectedSection?: string;
  dominantPeriod?: { year: number; month: number };
  aiEngineMeta?: AiEngineMeta;
}

export const ImportsView = () => {
  const {
    user,
    importWorkers,
    workers,
    attendance,
    sections,
    catalog,
    importBatches,
    aiConfig,
    analyzeWithSubq,
    addWorker,
    commitSmartImport,
    rollbackImportBatch,
    unimportedRows,
    setUnimportedRows,
    clearUnimportedRows,
  } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const [uploadTab, setUploadTab] = useState<'files' | 'outlook' | 'history'>('outlook');
  const [outlookText, setOutlookText] = useState('');
  const [outlookDefaultSection, setOutlookDefaultSection] = useState('');
  const [preferSubqForFiles, setPreferSubqForFiles] = useState(true);
  const [subqRunning, setSubqRunning] = useState(false);
  const [subqError, setSubqError] = useState<string | null>(null);
  const [aiSession, setAiSession] = useState<AiSessionState | null>(null);
  const [extractedAttachments, setExtractedAttachments] = useState<ExtractedAttachment[]>([]);
  const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(null);
  const [isRollingBack, setIsRollingBack] = useState(false);
  const [tabularSourceType, setTabularSourceType] = useState<SupportedSourceType>('FILE_XLSX');
  const [tabularFileName, setTabularFileName] = useState('Planilla');

  const [dragActive, setDragActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [step, setStep] = useState<'upload' | 'preview' | 'ai_preview' | 'unimported'>(() =>
    unimportedRows.length > 0 ? 'unimported' : 'upload'
  );
  const [showResultModal, setShowResultModal] = useState(false);
  const [result, setResult] = useState<{ applied: number; remainingErrors: number; kind: ImportMode; createdWorkers?: number } | null>(null);

  const [sheets, setSheets] = useState<LoadedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [headerRowIndex, setHeaderRowIndex] = useState(0);
  const [periodHint, setPeriodHint] = useState<PeriodHint | undefined>(undefined);
  const [sectionHint, setSectionHint] = useState<string | undefined>(undefined);
  const [mapping, setMapping] = useState<ColumnMapping>(EMPTY_MAPPING);
  const [mode, setMode] = useState<ImportMode>('workers');

  // Ediciones manuales sobre filas de previsualización (clave = row.id) y filtro de estado.
  const [editedRows, setEditedRows] = useState<ImportRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'error'>('all');
  const [creatingRowId, setCreatingRowId] = useState<string | null>(null);
  const [unimportedTab, setUnimportedTab] = useState<ImportMode>('attendance');

  const resetFlow = useCallback(() => {
    setStep('upload');
    setAiSession(null);
    setExtractedAttachments([]);
    setSheets([]);
    setActiveSheetIdx(0);
    setHeaders([]);
    setRows([]);
    setHeaderRowIndex(0);
    setPeriodHint(undefined);
    setSectionHint(undefined);
    setMapping(EMPTY_MAPPING);
    setEditedRows(null);
    setStatusFilter('all');
    setResult(null);
    setShowResultModal(false);
  }, []);

  const applySheetMatrix = useCallback((matrix: unknown[][], sheetName?: string) => {
    const { headers: detectedHeaders, rows: body, headerRowIndex: detectedHeaderRow, periodHint: detectedPeriod, sectionHint: detectedSection } = prepareSheet(matrix, sheetName);
    if (body.length > APP_CONFIG.limits.maxImportRows) {
      throw new Error(`Máximo ${APP_CONFIG.limits.maxImportRows.toLocaleString('es-CL')} filas por archivo.`);
    }
    const detectedMapping = { ...EMPTY_MAPPING, ...guessMapping(detectedHeaders, body) };
    setHeaders(detectedHeaders);
    setRows(body);
    setHeaderRowIndex(detectedHeaderRow);
    setPeriodHint(detectedPeriod);
    setSectionHint(detectedSection);
    setMapping(detectedMapping);
    setMode(suggestMode(detectedMapping, detectedHeaders, detectedPeriod));
    setEditedRows(null);
    setStatusFilter('all');
  }, []);

  const runAiOnText = useCallback((
    rawText: string,
    sourceType: SupportedSourceType,
    sourceName: string,
    defaultSec?: string
  ): boolean => {
    const parsed = parseOutlookTextWithAI(rawText, workers, attendance, catalog, {
      defaultSection: defaultSec || outlookDefaultSection || undefined,
      knownSections: sections,
    });
    if (parsed.rows.length === 0) return false;
    setAiSession({
      sourceType,
      sourceName,
      rawText,
      rows: parsed.rows,
      detectedSection: parsed.detectedSection,
      dominantPeriod: parsed.dominantPeriod,
      aiEngineMeta: { engine: 'local', rawJson: { sourceName, rows: parsed.rows } },
    });
    setStep('ai_preview');
    return true;
  }, [workers, attendance, catalog, outlookDefaultSection, sections]);

  const runSubqOnText = useCallback(async (
    rawText: string,
    sourceType: SupportedSourceType,
    sourceName: string,
    defaultSec?: string
  ): Promise<boolean> => {
    setSubqError(null);
    setSubqRunning(true);
    try {
      const res = await analyzeWithSubq({
        text: rawText,
        sourceType,
        sourceName,
      });
      if (!res.ok) {
        setSubqError(res.error);
        showToast(res.error, 'error');
        return false;
      }
      if (res.data.records.length === 0) {
        setSubqError('SubQ Savant 1.4 procesó el texto pero no identificó novedades estructuradas.');
        showToast('SubQ Savant 1.4 no detectó registros en el texto.', 'error');
        return false;
      }
      const parsed = buildSmartRowsFromSubq(
        res.data.records,
        workers,
        attendance,
        catalog,
        defaultSec || outlookDefaultSection || undefined
      );
      setAiSession({
        sourceType,
        sourceName,
        rawText,
        rows: parsed.rows,
        detectedSection: parsed.detectedSection,
        dominantPeriod: parsed.dominantPeriod,
        aiEngineMeta: {
          engine: 'subq',
          model: res.data.model,
          latencyMs: res.data.latencyMs,
          rawJson: res.data.rawJson,
        },
      });
      setStep('ai_preview');
      return true;
    } finally {
      setSubqRunning(false);
    }
  }, [analyzeWithSubq, workers, attendance, catalog, outlookDefaultSection, showToast]);

  const handleAnalyzeOutlookPaste = () => {
    setSubqError(null);
    if (!outlookText.trim()) {
      showToast('Pega el contenido del correo o tabla de Outlook antes de analizar.', 'error');
      return;
    }
    const ok = runAiOnText(outlookText, 'OUTLOOK_TEXT', 'Pegado directo Outlook');
    if (!ok) {
      showToast('No se detectaron registros de trabajadores/fechas en el texto pegado.', 'error');
    }
  };

  const handleAnalyzeOutlookWithSubq = async () => {
    if (!outlookText.trim()) {
      showToast('Pega el contenido del correo o tabla de Outlook antes de procesar con SubQ.', 'error');
      return;
    }
    await runSubqOnText(outlookText, 'OUTLOOK_TEXT', 'Pegado Outlook (SubQ Savant 1.4)');
  };

  const processBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setIsProcessing(true);
    try {
      const extracted = await extractFileContent(fileName, buffer);
      setExtractedAttachments(extracted.attachments);
      if (extracted.warnings.length > 0) {
        showToast(extracted.warnings[0], 'error');
      }

      if (extracted.sheets.length > 0) {
        let chosenIdx = 0;
        let loaded = false;
        let lastError: unknown = null;
        for (let i = 0; i < extracted.sheets.length; i++) {
          try {
            applySheetMatrix(extracted.sheets[i].matrix, extracted.sheets[i].name);
            chosenIdx = i;
            loaded = true;
            break;
          } catch (err) {
            lastError = err;
          }
        }
        if (loaded) {
          setTabularSourceType(extracted.sourceType);
          setTabularFileName(fileName);
          setSheets(extracted.sheets);
          setActiveSheetIdx(chosenIdx);
          setStep('preview');
          return;
        }
        if (!extracted.text.trim()) {
          throw lastError instanceof Error ? lastError : new Error('No se encontraron datos válidos en el archivo.');
        }
      }

      if (extracted.text.trim()) {
        const label = extracted.subject ? `${fileName} (${extracted.subject})` : fileName;
        if (preferSubqForFiles && aiConfig?.hasApiKey && aiConfig?.enabled) {
          const okSubq = await runSubqOnText(extracted.text, extracted.sourceType, label);
          if (okSubq) return;
        }
        const ok = runAiOnText(extracted.text, extracted.sourceType, label);
        if (ok) return;
      }

      if (extracted.attachments.length > 0) {
        showToast(`Se encontraron ${extracted.attachments.length} adjunto(s) en ${fileName}. Selecciónalos abajo para procesar.`, 'success');
        setStep('upload');
        return;
      }

      throw new Error('No se detectaron tablas ni texto de asistencia reconocible en el archivo.');
    } catch (error) {
      logEvent('warn', 'ImportsView', 'processFile', 'Error leyendo archivo de importación', { err: error });
      showToast(error instanceof Error ? error.message : 'No se pudo leer el archivo.', 'error');
    } finally {
      setIsProcessing(false);
    }
  }, [applySheetMatrix, runAiOnText, runSubqOnText, preferSubqForFiles, aiConfig, showToast]);

  const processFile = useCallback(async (file: File) => {
    if (!/\.(xlsx|xls|csv|pdf|docx|doc|txt|eml|msg)$/i.test(file.name)) {
      showToast('Formatos soportados: .xlsx, .xls, .csv, .pdf, .docx, .doc, .txt, .eml, .msg', 'error');
      return;
    }
    if (file.size > APP_CONFIG.limits.maxImportFileBytes) {
      showToast('El archivo supera los 5 MB.', 'error');
      return;
    }
    const buffer = await readAsArrayBuffer(file);
    await processBuffer(file.name, buffer);
  }, [processBuffer, showToast]);

  const handleSheetChange = (idx: number) => {
    const target = sheets[idx];
    if (!target) return;
    try {
      applySheetMatrix(target.matrix, target.name);
      setActiveSheetIdx(idx);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'La hoja seleccionada no tiene datos válidos.', 'error');
    }
  };

  const handleDrag = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'dragenter' || event.type === 'dragover') setDragActive(true);
    else if (event.type === 'dragleave') setDragActive(false);
  }, []);

  const handleDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }, [processFile]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void processFile(file);
    event.target.value = '';
  };

  // Análisis base derivado del archivo/mapeo cuando aún no hay ediciones manuales.
  const baseAnalysis = useMemo(
    () => analyzeRows({ headers, rows, mapping, mode, workers, headerRowIndex, periodHint, defaultSection: sectionHint }),
    [headers, rows, mapping, mode, workers, headerRowIndex, periodHint, sectionHint]
  );

  const hasUnimportedWorkers = unimportedRows.some(r => r.kind === 'worker');
  const hasUnimportedAttendance = unimportedRows.some(r => r.kind === 'attendance');
  const effectiveQueueMode: ImportMode =
    hasUnimportedWorkers && hasUnimportedAttendance
      ? unimportedTab
      : hasUnimportedWorkers
        ? 'workers'
        : 'attendance';

  // Análisis activo en previsualización o en cola de "No importados".
  const analysis = useMemo(() => {
    if (step === 'unimported') {
      return revalidateRows(unimportedRows, effectiveQueueMode, workers);
    }
    if (editedRows) {
      return revalidateRows(editedRows, mode, workers);
    }
    return baseAnalysis;
  }, [step, unimportedRows, effectiveQueueMode, editedRows, mode, workers, baseAnalysis]);

  const setField = (field: ImportField, value: number) => {
    setEditedRows(null);
    setMapping(prev => ({ ...prev, [field]: value }));
  };

  const handleModeChange = (nextMode: ImportMode) => {
    setEditedRows(null);
    setMode(nextMode);
  };

  const updateRowInActiveList = (rowId: string, updater: (row: ImportRow) => ImportRow) => {
    if (step === 'unimported') {
      setUnimportedRows(prev => prev.map(r => (r.id === rowId ? updater(r) : r)));
      return;
    }
    const source = editedRows ?? baseAnalysis.rows;
    setEditedRows(source.map(r => (r.id === rowId ? updater(r) : r)));
  };

  const removeRowFromActiveList = (rowId: string) => {
    if (step === 'unimported') {
      setUnimportedRows(prev => prev.filter(r => r.id !== rowId));
      return;
    }
    const source = editedRows ?? baseAnalysis.rows;
    setEditedRows(source.filter(r => r.id !== rowId));
  };

  const handleQuickCreateWorker = async (row: AttendanceImportRow) => {
    const name = row.rawName.trim();
    const rut = row.rawRut.trim();
    if (name.length < 4) {
      showToast('Completa un nombre de al menos 4 caracteres antes de crear el trabajador.', 'error');
      return;
    }
    const rutError = getRutError(rut);
    if (rutError) {
      showToast(`RUT inválido para crear trabajador: ${rutError}`, 'error');
      return;
    }
    if (workers.some(w => cleanRut(w.rut) === cleanRut(rut))) {
      showToast('Ya existe un trabajador con ese RUT.', 'error');
      return;
    }

    setCreatingRowId(row.id);
    try {
      const ok = await addWorker({
        name,
        rut: formatRut(rut),
        section: sectionHint ?? sections[0] ?? 'Sin Sección',
        jobTitle: 'Importado',
        hireDate: formatDateKey(new Date()),
        shift: 'Mañana',
      });
      if (ok) {
        showToast(`Trabajador "${name}" creado y vinculado.`, 'success');
      } else {
        showToast('No se pudo crear el trabajador.', 'error');
      }
    } finally {
      setCreatingRowId(null);
    }
  };

  const confirmImport = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      const remainingErrors = analysis.rows.filter(r => r.status === 'error');
      if (analysis.kind === 'workers') {
        const valid = analysis.rows
          .filter((row): row is WorkerImportRow => row.status === 'valid' && !!row.parsedWorker)
          .map(row => row.parsedWorker!);
        if (!valid.length) return;
        const applied = await importWorkers(valid);
        if (applied === 0) {
          showToast('No se pudieron importar los trabajadores.', 'error');
          return;
        }
        if (step === 'unimported') {
          setUnimportedRows(prev => [
            ...prev.filter(r => r.kind !== 'worker'),
            ...remainingErrors,
          ]);
        } else if (remainingErrors.length > 0) {
          setUnimportedRows(prev => [
            ...prev,
            ...remainingErrors.map((r, i) => ({ ...r, id: `pend-w-${Date.now()}-${i}` })),
          ]);
        }
        setResult({ applied, remainingErrors: remainingErrors.length, kind: 'workers' });
      } else {
        const valid = analysis.rows.filter(
          (row): row is AttendanceImportRow =>
            row.status === 'valid' && !!row.workerId && !!row.dateKey && !!row.parsedStatus
        );
        if (!valid.length) return;
        const workerSectionById = new Map(workers.map(w => [w.id, w.section]));
        const batch = await commitSmartImport({
          sourceType: tabularSourceType,
          sourceName: sheets[activeSheetIdx]?.name ? `${tabularFileName} · ${sheets[activeSheetIdx].name}` : tabularFileName,
          rawExcerpt: headers.join(' | ').slice(0, 500),
          rejectedCount: remainingErrors.length,
          modifiedCount: editedRows ? editedRows.length : 0,
          newWorkers: [],
          records: valid.map(row => ({
            workerId: row.workerId!,
            dateKey: row.dateKey!,
            status: row.parsedStatus!,
            typeCode: row.parsedStatus === AttendanceStatus.ABSENT && (row.rawComment || buildImportComment(row.parsedStatus, row.rawStatus, row.rawComment))
              ? 'ABSENT_JUSTIFIED'
              : row.parsedStatus!,
            section: workerSectionById.get(row.workerId!),
            reason: row.rawStatus,
            comment: buildImportComment(row.parsedStatus!, row.rawStatus, row.rawComment),
          })),
        });
        if (!batch || batch.acceptedCount === 0) {
          showToast('No se pudieron aplicar los registros de asistencia.', 'error');
          return;
        }
        const applied = batch.acceptedCount;
        if (step === 'unimported') {
          setUnimportedRows(prev => [
            ...prev.filter(r => r.kind !== 'attendance'),
            ...remainingErrors,
          ]);
        } else if (remainingErrors.length > 0) {
          setUnimportedRows(prev => [
            ...prev,
            ...remainingErrors.map((r, i) => ({ ...r, id: `pend-a-${Date.now()}-${i}` })),
          ]);
        }
        setResult({ applied, remainingErrors: remainingErrors.length, kind: 'attendance' });
      }
      setShowResultModal(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const downloadLog = () => {
    let header: string;
    let lines: string[];
    if (analysis.kind === 'workers') {
      header = 'Fila,Nombre,RUT,Sección,Errores';
      lines = analysis.rows
        .filter(row => row.status === 'error')
        .map(row => [
          row.index,
          escapeCsvCell(row.rawName),
          escapeCsvCell(row.rawRut),
          escapeCsvCell(row.rawSection),
          escapeCsvCell(row.errors.join('; ')),
        ].join(','));
    } else {
      header = 'Fila,Nombre,RUT,Fecha,Tipo,Observación,Errores';
      lines = analysis.rows
        .filter(row => row.status === 'error')
        .map(row => [
          row.index,
          escapeCsvCell(row.rawName),
          escapeCsvCell(row.rawRut),
          escapeCsvCell(row.rawDate),
          escapeCsvCell(row.rawStatus),
          escapeCsvCell(row.rawComment ?? ''),
          escapeCsvCell(row.errors.join('; ')),
        ].join(','));
    }
    const blob = new Blob([`\uFEFF${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'errores_import.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const mappingSelect = (field: ImportField, required: boolean) => (
    <label className="flex flex-col gap-1 text-xs font-bold text-slate-600 dark:text-slate-300">
      <span>{FIELD_LABELS[field]} {required && <span className="text-red-500">*</span>}</span>
      <select
        className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm font-normal"
        value={mapping[field] ?? NO_COLUMN}
        onChange={event => setField(field, Number(event.target.value))}
        aria-label={`Columna para ${FIELD_LABELS[field]}`}
      >
        <option value={NO_COLUMN}>— No asignada —</option>
        {headers.map((header, index) => (
          <option key={index} value={index}>{header}</option>
        ))}
      </select>
    </label>
  );

  const handleRollback = async () => {
    if (!rollbackTargetId) return;
    setIsRollingBack(true);
    try {
      const ok = await rollbackImportBatch(rollbackTargetId);
      if (ok) showToast('Lote revertido y estado restaurado correctamente.', 'success');
      else showToast('No se pudo revertir el lote.', 'error');
      setRollbackTargetId(null);
    } finally {
      setIsRollingBack(false);
    }
  };

  if (step === 'ai_preview' && aiSession) {
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto animate-fadeIn h-[calc(100vh-100px)] flex flex-col">
        {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

        <BaseModal
          isOpen={showResultModal}
          onClose={() => {
            setShowResultModal(false);
            if ((result?.remainingErrors ?? 0) > 0) setStep('unimported');
            else resetFlow();
          }}
          title="Importación IA completada"
        >
          <div className="text-center p-6">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
              <Icon name="check" className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold dark:text-white">¡Transacción confirmada!</h3>
            <p className="text-slate-600 dark:text-gray-400 my-2 text-sm">
              Se registraron <strong>{result?.applied ?? 0}</strong> novedades
              {result?.createdWorkers ? ` y se crearon ${result.createdWorkers} trabajador(es)` : ''}.
            </p>
            {(result?.remainingErrors ?? 0) > 0 && (
              <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
                {result?.remainingErrors} fila(s) no importadas quedaron guardadas en la bandeja de corrección.
              </div>
            )}
            <div className="flex flex-col gap-2 mt-4">
              {(result?.remainingErrors ?? 0) > 0 && (
                <Button onClick={() => { setShowResultModal(false); setStep('unimported'); }}>
                  Editar {result?.remainingErrors} pendiente(s) ahora
                </Button>
              )}
              <Button variant={(result?.remainingErrors ?? 0) > 0 ? 'secondary' : 'primary'} onClick={resetFlow}>
                Volver al importador
              </Button>
            </div>
          </div>
        </BaseModal>

        <OutlookAiPreview
          sourceType={aiSession.sourceType}
          sourceName={aiSession.sourceName}
          rawText={aiSession.rawText}
          initialRows={aiSession.rows}
          detectedSection={aiSession.detectedSection}
          dominantPeriod={aiSession.dominantPeriod}
          aiEngineMeta={aiSession.aiEngineMeta}
          onCancel={resetFlow}
          onSaveUnimported={rejected => {
            const converted: AttendanceImportRow[] = rejected.map((r, i) => ({
              kind: 'attendance',
              id: `pend-ai-${Date.now()}-${i}`,
              index: r.lineNumber,
              rawName: r.workerName,
              rawRut: r.rut,
              rawDate: r.dateKey,
              rawStatus: r.rawNovelty || r.reason || r.typeCode,
              rawComment: r.comment || undefined,
              dateKey: r.dateKey || undefined,
              parsedStatus: r.status,
              workerId: r.workerId,
              workerName: r.workerName,
              status: 'error',
              errors: r.issues.length > 0 ? r.issues : ['Pendiente de revisión manual'],
            }));
            setUnimportedRows(prev => [...prev, ...converted]);
          }}
          onCommitted={summary => {
            setResult({
              applied: summary.accepted,
              remainingErrors: summary.unimportedCount,
              kind: 'attendance',
              createdWorkers: summary.createdWorkers,
            });
            setShowResultModal(true);
          }}
        />
      </div>
    );
  }

  if (step === 'upload') {
    return (
      <div className="p-6 max-w-5xl mx-auto animate-fadeIn space-y-6">
        {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

        <ConfirmationModal
          isOpen={!!rollbackTargetId}
          title="Revertir importación (Rollback)"
          message="Esta acción restaurará las marcas previas a la importación y eliminará los registros nuevos de este lote en una transacción segura. ¿Deseas continuar?"
          confirmText="Sí, revertir lote"
          type="warning"
          isLoading={isRollingBack}
          onConfirm={() => void handleRollback()}
          onCancel={() => setRollbackTargetId(null)}
        />

        {unimportedRows.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon name="alert" className="w-6 h-6 text-amber-600 shrink-0" />
              <div>
                <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                  Tienes {unimportedRows.length} registro{unimportedRows.length === 1 ? '' : 's'} pendiente{unimportedRows.length === 1 ? '' : 's'} por corregir
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Puedes editarlos directamente en la app y reintentar la importación sin volver a subir el archivo.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={clearUnimportedRows}>Descartar</Button>
              <Button size="sm" onClick={() => setStep('unimported')}>Editar no importados ({unimportedRows.length})</Button>
            </div>
          </div>
        )}

        {/* Modalidades */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-black dark:text-white">Importador Inteligente Outlook & Archivos</h2>
            <p className="text-sm text-slate-500">Procesa correos pegados de Outlook, tablas Excel/CSV, PDF, Word y archivos de correo con validación IA y rollback transaccional.</p>
          </div>
          <div className="flex bg-slate-100 dark:bg-gray-800 p-1 rounded-xl border border-slate-200 dark:border-gray-700">
            <button
              type="button"
              onClick={() => setUploadTab('files')}
              className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 ${uploadTab === 'files' ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-white shadow-xs' : 'text-slate-500'}`}
            >
              <Icon name="upload" className="w-4 h-4" /> Archivos (XLSX/CSV/PDF/DOC/DOCX/EML/MSG)
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('outlook')}
              className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 ${uploadTab === 'outlook' ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-white shadow-xs' : 'text-slate-500'}`}
            >
              <Icon name="mail" className="w-4 h-4" /> Pegar Correo Outlook (IA)
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('history')}
              className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 ${uploadTab === 'history' ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-white shadow-xs' : 'text-slate-500'}`}
            >
              <Icon name="history" className="w-4 h-4" /> Auditoría ({importBatches.length})
            </button>
          </div>
        </div>

        {uploadTab === 'outlook' && (
          <Card className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg dark:text-white">Pegado directo desde Outlook</h3>
                <p className="text-xs text-slate-500">
                  Pega el cuerpo del correo (fechas sueltas, rangos, RUT con distintos formatos, retiros con hora, licencias L/M, permisos, atrasos o tablas copiadas).
                </p>
              </div>
              <label className="text-xs font-bold text-slate-500 flex items-center gap-2">
                Sección por defecto (opcional):
                <select
                  value={outlookDefaultSection}
                  onChange={e => setOutlookDefaultSection(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-normal"
                >
                  <option value="">Detectar automático</option>
                  {sections.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
            </div>
            <textarea
              value={outlookText}
              onChange={e => { setOutlookText(e.target.value); setSubqError(null); }}
              rows={12}
              placeholder={'Ejemplo:\nAsistencia sellado noviembre 2026.\n02-11-2026\nJonathan Fernández       RUT: 18.031.944-1     L / M\nLuis Apablaza   RUT: 10.445.448-8     S / Aviso\nSergio Astorga    RUT: 15.079.703-9     Se retira a las 07:46 horas'}
              className="w-full p-4 rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-900 dark:text-white font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {subqError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                <span><strong>Error SubQ Savant 1.4:</strong> {subqError}</span>
                <Button size="sm" variant="secondary" onClick={handleAnalyzeOutlookPaste}>
                  Analizar con motor estructural local
                </Button>
              </div>
            )}
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Badge color={aiConfig?.hasApiKey && aiConfig.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                  {aiConfig?.hasApiKey && aiConfig.enabled
                    ? `SubQ ${aiConfig.model} listo (${aiConfig.keyHint})`
                    : 'SubQ no configurado — disponible motor local'}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => { setOutlookText(''); setSubqError(null); }} disabled={!outlookText}>Limpiar</Button>
                <Button variant="soft" onClick={handleAnalyzeOutlookPaste} disabled={subqRunning}>
                  Analizar estructura local
                </Button>
                <Button
                  onClick={() => void handleAnalyzeOutlookWithSubq()}
                  isLoading={subqRunning}
                  icon="sparkles"
                >
                  Procesar con SubQ Savant 1.4
                </Button>
              </div>
            </div>
          </Card>
        )}

        {uploadTab === 'files' && (
          <>
            <Card className={`p-10 text-center border-2 border-dashed transition-all ${dragActive ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20' : 'border-slate-300 dark:border-gray-700'}`}>
              <div onDragEnter={handleDrag} onDragLeave={handleDrag} onDragOver={handleDrag} onDrop={handleDrop} className="py-10">
                <Icon name="upload" className="w-16 h-16 mx-auto text-indigo-500 mb-4" />
                <h3 className="text-2xl font-bold dark:text-white">Importación multi-formato con IA</h3>
                <p className="text-slate-500 my-3 max-w-xl mx-auto text-sm">
                  Sube planillas (<span className="font-semibold">.xlsx, .xls, .csv</span>), documentos (<span className="font-semibold">.pdf, .docx, .doc, .txt</span>) o correos exportados de Outlook (<span className="font-semibold">.eml, .msg</span> con adjuntos).
                </p>
                {aiConfig?.hasApiKey && aiConfig.enabled && (
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300 mb-4 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferSubqForFiles}
                      onChange={e => setPreferSubqForFiles(e.target.checked)}
                    />
                    Interpretar documentos y correos con SubQ Savant 1.4 ({aiConfig.keyHint})
                  </label>
                )}
                <p className="text-xs text-slate-400 mb-6">Máx. 5 MB · Detección de hojas, encabezados, tablas, correos y adjuntos</p>
                <label className="cursor-pointer inline-block">
                  <input type="file" className="hidden" accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,.txt,.eml,.msg" onChange={handleFileChange} />
                  <span className={`inline-block px-6 py-3 rounded-xl font-bold text-white transition-colors shadow-lg shadow-indigo-500/30 ${isProcessing ? 'bg-indigo-400 cursor-wait' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
                    {isProcessing ? 'Analizando…' : 'Seleccionar archivo'}
                  </span>
                </label>
              </div>
            </Card>

            {extractedAttachments.length > 0 && (
              <Card className="p-4 border border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-900/10">
                <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200 mb-2">
                  Adjuntos extraídos del correo ({extractedAttachments.length}):
                </p>
                <div className="flex flex-wrap gap-2">
                  {extractedAttachments.map((att, idx) => (
                    <Button
                      key={idx}
                      size="sm"
                      variant="secondary"
                      icon="file"
                      onClick={() => {
                        const copy = new Uint8Array(att.content.byteLength);
                        copy.set(att.content);
                        void processBuffer(att.filename, copy.buffer);
                      }}
                    >
                      Procesar: {att.filename}
                    </Button>
                  ))}
                </div>
              </Card>
            )}
          </>
        )}

        {uploadTab === 'history' && (
          <Card className="overflow-hidden">
            <div className="p-4 border-b border-slate-100 dark:border-gray-700 flex items-center justify-between">
              <h3 className="font-bold dark:text-white">Historial y auditoría de importaciones</h3>
              <span className="text-xs text-slate-500">{importBatches.length} lote(s)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-gray-900 text-slate-500 uppercase font-bold">
                  <tr>
                    <th className="p-3">Fecha</th>
                    <th className="p-3">Origen / Archivo</th>
                    <th className="p-3">Usuario</th>
                    <th className="p-3 text-center">Aceptados</th>
                    <th className="p-3 text-center">Rechazados</th>
                    <th className="p-3 text-center">Editados / Nuevos</th>
                    <th className="p-3">Estado</th>
                    <th className="p-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {importBatches.map(b => (
                    <tr key={b.id}>
                      <td className="p-3 text-slate-500 whitespace-nowrap">{new Date(b.createdAt).toLocaleString('es-CL')}</td>
                      <td className="p-3">
                        <div className="font-bold dark:text-white">{b.sourceName}</div>
                        <div className="text-[10px] text-slate-400">{b.sourceType}</div>
                      </td>
                      <td className="p-3 dark:text-gray-300">{b.importedBy ?? 'sistema'}</td>
                      <td className="p-3 text-center font-bold text-emerald-600">{b.acceptedCount}</td>
                      <td className="p-3 text-center text-red-500">{b.rejectedCount}</td>
                      <td className="p-3 text-center text-slate-500">{b.modifiedCount} / +{b.createdWorkersCount} trab.</td>
                      <td className="p-3">
                        <Badge className={b.status === 'ROLLED_BACK' ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-700'}>
                          {b.status === 'ROLLED_BACK' ? 'Revertido' : 'Aplicado'}
                        </Badge>
                      </td>
                      <td className="p-3 text-right">
                        {b.status === 'APPLIED' && user?.role === UserRole.ADMIN && (
                          <Button size="sm" variant="danger" icon="undo" onClick={() => setRollbackTargetId(b.id)}>
                            Rollback
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {importBatches.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400">Aún no se han registrado lotes importados.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    );
  }

  const wideColumns = step === 'preview' && analysis.kind === 'attendance' && analysis.wideFormat
    ? dateColumnsOf(headers, periodHint).length
    : 0;
  const displayedRows = analysis.rows.filter(r => statusFilter === 'all' || r.status === statusFilter);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto animate-fadeIn h-[calc(100vh-100px)] flex flex-col">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

      <datalist id="import-sections-list">
        {sections.map(s => <option key={s} value={s} />)}
      </datalist>

      <BaseModal isOpen={showResultModal} onClose={() => {
        setShowResultModal(false);
        if ((result?.remainingErrors ?? 0) > 0) setStep('unimported');
        else resetFlow();
      }} title="Importación completada">
        <div className="text-center p-6">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4">
            <Icon name="check" className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-bold dark:text-white">¡Listo!</h3>
          <p className="text-slate-600 dark:text-gray-400 mb-4">
            {result?.kind === 'workers'
              ? `Se importaron ${result.applied} trabajador${result.applied === 1 ? '' : 'es'}.`
              : `Se aplicaron ${result?.applied ?? 0} registro${result?.applied === 1 ? '' : 's'} de asistencia/ausencia.`}
          </p>
          {(result?.remainingErrors ?? 0) > 0 && (
            <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold">
              Quedaron {result?.remainingErrors} fila(s) sin importar guardadas en la cola de corrección para que las edites sin perder nada.
            </div>
          )}
          <div className="flex flex-col gap-2 mt-4">
            {(result?.remainingErrors ?? 0) > 0 && (
              <Button onClick={() => { setShowResultModal(false); setStep('unimported'); }}>
                Editar {result?.remainingErrors} no importado(s) ahora
              </Button>
            )}
            <Button variant={(result?.remainingErrors ?? 0) > 0 ? 'secondary' : 'primary'} onClick={resetFlow}>
              Subir otro archivo
            </Button>
          </div>
        </div>
      </BaseModal>

      <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-xs border border-slate-100 dark:border-gray-700 mb-4 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h2 className="text-xl font-black dark:text-white">
              {step === 'unimported' ? 'Registros no importados — Editor en vivo' : 'Previsualización, mapeo y edición en línea'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {step === 'unimported'
                ? 'Corrige directamente cada campo con error o crea trabajadores faltantes y vuelve a importar.'
                : 'Puedes corregir cualquier celda directamente en la tabla antes de confirmar. Las filas con error que queden se guardarán para corregirlas después.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {step === 'preview' && sheets.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-500">
                Hoja:
                <select
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs font-normal"
                  value={activeSheetIdx}
                  onChange={e => handleSheetChange(Number(e.target.value))}
                >
                  {sheets.map((s, idx) => <option key={idx} value={idx}>{s.name}</option>)}
                </select>
              </label>
            )}

            {step === 'preview' && (
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-500">
                Tipo:
                <select
                  id="import-mode"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm font-normal"
                  value={mode}
                  onChange={event => handleModeChange(event.target.value as ImportMode)}
                >
                  <option value="workers">Importar trabajadores</option>
                  <option value="attendance">Importar asistencia/ausencias</option>
                </select>
              </label>
            )}

            {step === 'unimported' && hasUnimportedWorkers && hasUnimportedAttendance && (
              <div className="flex p-1 bg-slate-100 dark:bg-gray-900 rounded-lg">
                <button
                  type="button"
                  onClick={() => setUnimportedTab('workers')}
                  className={`px-3 py-1 rounded text-xs font-bold ${effectiveQueueMode === 'workers' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
                >
                  Trabajadores
                </button>
                <button
                  type="button"
                  onClick={() => setUnimportedTab('attendance')}
                  className={`px-3 py-1 rounded text-xs font-bold ${effectiveQueueMode === 'attendance' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
                >
                  Asistencia
                </button>
              </div>
            )}

            {step === 'unimported' && (
              <Button size="sm" variant="secondary" onClick={resetFlow}>Volver a subir archivo</Button>
            )}
          </div>
        </div>

        {step === 'preview' && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            {mappingSelect('name', mode === 'workers')}
            {mappingSelect('rut', mode === 'workers')}
            {mode === 'workers' ? (
              <>
                {mappingSelect('section', false)}
                {mappingSelect('jobTitle', false)}
                {mappingSelect('shift', false)}
                {mappingSelect('hireDate', false)}
              </>
            ) : (
              <>
                {mappingSelect('date', wideColumns === 0)}
                {mappingSelect('status', wideColumns === 0)}
                {mappingSelect('comment', false)}
                <div className="flex flex-col gap-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                  <span>Período (si columnas son 1..31)</span>
                  <input
                    type="month"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm font-normal"
                    value={periodHint ? `${periodHint.year}-${String(periodHint.month).padStart(2, '0')}` : ''}
                    onChange={e => {
                      const val = e.target.value;
                      if (!val) { setPeriodHint(undefined); return; }
                      const [y, m] = val.split('-').map(Number);
                      if (y && m) setPeriodHint({ year: y, month: m });
                    }}
                  />
                </div>
              </>
            )}
          </div>
        )}

        {wideColumns > 0 && (
          <p className="text-xs font-bold text-indigo-600 dark:text-indigo-300">
            Formato ancho detectado: {wideColumns} columnas de días.
          </p>
        )}

        <div className="flex flex-wrap gap-2 items-center pt-1">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${statusFilter === 'all' ? 'bg-slate-800 text-white border-slate-800 dark:bg-white dark:text-slate-900' : 'border-slate-200 text-slate-600 dark:border-gray-700 dark:text-gray-300'}`}
          >
            Todas ({analysis.rows.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('valid')}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${statusFilter === 'valid' ? 'bg-emerald-600 text-white border-emerald-600' : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-300'}`}
          >
            Válidas ({analysis.valid})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('error')}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${statusFilter === 'error' ? 'bg-red-600 text-white border-red-600' : 'border-red-200 bg-red-50 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'}`}
          >
            Con error ({analysis.error})
          </button>

          {analysis.error > 0 && (
            <button onClick={downloadLog} className="ml-auto text-xs font-bold text-red-600 hover:underline">
              Descargar {analysis.error} error(es) CSV
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-hidden border border-slate-200 dark:border-gray-700 rounded-2xl bg-white dark:bg-gray-800 shadow-xs flex flex-col">
        <div className="overflow-auto flex-1">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-gray-900 uppercase font-bold text-slate-500 sticky top-0 z-10">
              <tr>
                <th className="p-2.5 text-center">#</th>
                <th className="p-2.5">Nombre</th>
                <th className="p-2.5">RUT</th>
                {analysis.kind === 'workers' ? (
                  <>
                    <th className="p-2.5">Sección</th>
                    <th className="p-2.5">Cargo</th>
                    <th className="p-2.5">Turno</th>
                  </>
                ) : (
                  <>
                    <th className="p-2.5">Trabajador asignado</th>
                    <th className="p-2.5">Fecha</th>
                    <th className="p-2.5">Estado</th>
                    <th className="p-2.5">Observación</th>
                  </>
                )}
                <th className="p-2.5 text-center">Validación</th>
                <th className="p-2.5">Detalle / Acción</th>
                <th className="p-2.5 text-center">Quitar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
              {displayedRows.slice(0, 200).map(row => (
                <tr key={row.id} className={row.status === 'error' ? 'bg-red-50/40 dark:bg-red-900/10' : ''}>
                  <td className="p-2 text-center text-slate-400">{row.index}</td>
                  <td className="p-2">
                    <input
                      type="text"
                      value={row.rawName}
                      onChange={e => updateRowInActiveList(row.id, cur => ({ ...cur, rawName: e.target.value, ...(cur.kind === 'attendance' ? { workerId: undefined } : {}) }))}
                      className="w-36 px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                      placeholder="Nombre completo"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="text"
                      value={row.rawRut}
                      onChange={e => updateRowInActiveList(row.id, cur => ({ ...cur, rawRut: e.target.value, ...(cur.kind === 'attendance' ? { workerId: undefined } : {}) }))}
                      className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-mono dark:text-white"
                      placeholder="12.345.678-9"
                    />
                  </td>

                  {row.kind === 'worker' ? (
                    <>
                      <td className="p-2">
                        <input
                          type="text"
                          list="import-sections-list"
                          value={row.rawSection}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'worker' ? { ...cur, rawSection: e.target.value } : cur))}
                          className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={row.rawJobTitle ?? ''}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'worker' ? { ...cur, rawJobTitle: e.target.value } : cur))}
                          className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                          placeholder="Cargo"
                        />
                      </td>
                      <td className="p-2">
                        <select
                          value={row.rawShift === 'Tarde' ? 'Tarde' : 'Mañana'}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'worker' ? { ...cur, rawShift: e.target.value } : cur))}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                        >
                          <option value="Mañana">Mañana</option>
                          <option value="Tarde">Tarde</option>
                        </select>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="p-2">
                        <select
                          value={row.workerId ?? ''}
                          onChange={e => {
                            const selected = workers.find(w => w.id === e.target.value);
                            updateRowInActiveList(row.id, cur =>
                              cur.kind === 'attendance'
                                ? {
                                    ...cur,
                                    workerId: selected?.id,
                                    rawName: selected?.name ?? cur.rawName,
                                    rawRut: selected?.rut ?? cur.rawRut,
                                  }
                                : cur
                            );
                          }}
                          className="w-40 px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                        >
                          <option value="">— Auto / No encontrado —</option>
                          {workers.map(w => (
                            <option key={w.id} value={w.id}>{w.name} ({w.rut})</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="date"
                          value={row.dateKey ?? ''}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'attendance' ? { ...cur, rawDate: e.target.value } : cur))}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                        />
                        {!row.dateKey && row.rawDate && (
                          <div className="text-[10px] text-red-500 mt-0.5">Orig: {row.rawDate}</div>
                        )}
                      </td>
                      <td className="p-2">
                        <select
                          value={row.parsedStatus ?? ''}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'attendance' ? { ...cur, rawStatus: e.target.value } : cur))}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                        >
                          <option value="">{row.rawStatus ? `Sin reconocer (${row.rawStatus})` : 'Seleccione…'}</option>
                          {Object.values(AttendanceStatus).map(st => (
                            <option key={st} value={STATUS_CONFIG[st].label}>{statusLabel(st)}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={row.rawComment ?? ''}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'attendance' ? { ...cur, rawComment: e.target.value } : cur))}
                          className="w-32 px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                          placeholder="Observación"
                        />
                      </td>
                    </>
                  )}

                  <td className="p-2 text-center">
                    {row.status === 'valid'
                      ? <Badge className="bg-emerald-100 text-emerald-700">Válida</Badge>
                      : <Badge className="bg-red-100 text-red-700">Error</Badge>}
                  </td>

                  <td className="p-2 text-red-600 dark:text-red-400">
                    <div>{row.errors.join(', ')}</div>
                    {row.kind === 'attendance' && !row.workerId && (
                      <button
                        type="button"
                        disabled={creatingRowId === row.id}
                        onClick={() => void handleQuickCreateWorker(row)}
                        className="mt-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline"
                      >
                        {creatingRowId === row.id ? 'Creando…' : '+ Crear trabajador con estos datos'}
                      </button>
                    )}
                  </td>

                  <td className="p-2 text-center">
                    <button
                      type="button"
                      onClick={() => removeRowFromActiveList(row.id)}
                      aria-label="Quitar fila"
                      className="text-slate-400 hover:text-red-500 font-bold px-2 py-1"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {displayedRows.length > 200 && (
            <div className="p-3 text-xs text-slate-400 text-center">Mostrando 200 de {displayedRows.length} filas. Usa los filtros para revisar errores.</div>
          )}
          {displayedRows.length === 0 && (
            <div className="p-8 text-center text-slate-400 text-sm">No hay filas para mostrar en este filtro.</div>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap justify-between items-center gap-3">
        <div className="text-xs text-slate-500">
          {analysis.error > 0
            ? `${analysis.error} fila(s) con error pueden editarse ahora o quedarán en la cola de pendientes.`
            : 'Todas las filas están válidas y listas para guardar.'}
        </div>
        <div className="flex gap-3">
          {step === 'unimported' ? (
            <Button variant="secondary" onClick={clearUnimportedRows} disabled={isSubmitting}>Limpiar pendientes</Button>
          ) : (
            <Button variant="secondary" onClick={resetFlow} disabled={isSubmitting}>Cancelar</Button>
          )}
          <Button
            onClick={() => void confirmImport()}
            isLoading={isSubmitting}
            disabled={analysis.valid === 0}
            className="bg-indigo-600 text-white hover:bg-indigo-700"
          >
            {analysis.kind === 'workers'
              ? `Importar ${analysis.valid} válido${analysis.valid === 1 ? '' : 's'}`
              : `Aplicar ${analysis.valid} válido${analysis.valid === 1 ? '' : 's'}`}
          </Button>
        </div>
      </div>
    </div>
  );
};
