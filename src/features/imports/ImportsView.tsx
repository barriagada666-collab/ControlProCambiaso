import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, type BadgeTone, BaseModal, Button, Card, ConfirmationModal, Icon, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG } from '../../config/appConfig';
import { useToast } from '../../hooks/useToast';
import { logEvent } from '../../utils/logger';
import { AttendanceStatus, type SubqExtractedRecord, UserRole } from '../../types/domain';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { formatDateKey } from '../../utils/dateUtils';
import { triggerBlobDownload } from '../../services/excelExportService';
import { recordExportAuditApi, previewImportMatchesApi, type ImportMatchPreview } from '../../services/apiClient';
import {
  extractFileContent,
  type ExtractedAttachment,
  type ExtractedFileContent,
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
  resolveOfficialImportCode,
  statusLabel,
  suggestMode,
} from './importParser';
import {
  buildSmartRowsFromHybridSubq,
  buildSmartRowsFromSubq,
  parseOutlookTextWithAI,
  parsePastedTsvMatrixToSheets,
  prepareTabularHybridForSubq,
  serializeExtractedSheetsForSubq,
  type SmartImportRow,
  type SubqSheetChunk,
} from './outlookAiParser';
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

const MATCH_LABELS: Record<string, string> = {
  TOTAL: 'Analizados',
  EXACT_RUT: 'RUT exacto',
  PROBABLE_NAME: 'Nombre probable',
  PARTIAL_MATCH: 'Coincidencia parcial',
  INACTIVE_WORKER: 'Trabajador inactivo',
  NEW_WORKER: 'Trabajador nuevo',
  DUPLICATE_IN_FILE: 'Duplicado en archivo',
  INSUFFICIENT_DATA: 'Datos insuficientes',
  CONFLICT: 'Conflicto',
};

const MATCH_BADGE_TONE: Record<string, BadgeTone> = {
  EXACT_RUT: 'success',
  PROBABLE_NAME: 'info',
  PARTIAL_MATCH: 'warning',
  INACTIVE_WORKER: 'special',
  NEW_WORKER: 'info',
  DUPLICATE_IN_FILE: 'warning',
  INSUFFICIENT_DATA: 'neutral',
  CONFLICT: 'danger',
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
    authToken,
    importWorkers,
    workers,
    attendance,
    sections,
    catalog,
    planning,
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
  const [pendingConfirm, setPendingConfirm] = useState<'clear_unimported' | 'confirm_tabular' | null>(null);
  const subqAbortRef = useRef<AbortController | null>(null);
  const cancelSubqAnalysis = useCallback(() => {
    subqAbortRef.current?.abort();
    setProcessingLabel('Cancelando análisis IA…');
  }, []);
  const [tabularSourceType, setTabularSourceType] = useState<SupportedSourceType>('FILE_XLSX');
  const [tabularFileName, setTabularFileName] = useState('Planilla');

  const [dragActive, setDragActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState('Analizando…');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const aiReady = Boolean(aiConfig?.hasApiKey && aiConfig?.enabled);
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
  const [tabularPage, setTabularPage] = useState(1);
  const [creatingRowId, setCreatingRowId] = useState<string | null>(null);
  const [unimportedTab, setUnimportedTab] = useState<ImportMode>('attendance');

  // Revisión de coincidencias antes de confirmar: resolución humana por fila.
  type MatchAction = 'PENDING' | 'ASSIGN' | 'REACTIVATE' | 'CREATE' | 'EXCLUDE' | 'KEEP_EXISTING' | 'KEEP_IMPORTED';
  interface MatchResolution { action: MatchAction; workerId?: string }
  const [matchOpen, setMatchOpen] = useState(false);
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchPreview, setMatchPreview] = useState<ImportMatchPreview | null>(null);
  const [matchSelected, setMatchSelected] = useState<Set<string>>(new Set());
  const [matchResolutions, setMatchResolutions] = useState<Record<string, MatchResolution>>({});
  const [matchBulkAction, setMatchBulkAction] = useState<MatchAction>('ASSIGN');
  const [matchBulkWorkerId, setMatchBulkWorkerId] = useState('');
  const [matchWorkerSearch, setMatchWorkerSearch] = useState('');
  const [matchReactivationIds, setMatchReactivationIds] = useState<Set<string>>(new Set());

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
    setTabularPage(1);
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
    setTabularPage(1);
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
      planning,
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
  }, [workers, attendance, catalog, outlookDefaultSection, sections, planning]);

  const runSubqChunks = useCallback(async (
    chunks: SubqSheetChunk[],
    sourceType: SupportedSourceType,
    sourceName: string,
    defaultSec?: string
  ): Promise<{ ok: true; count: number } | { ok: false; error: string }> => {
    setSubqError(null);
    setSubqRunning(true);
    const abortController = new AbortController();
    subqAbortRef.current = abortController;
    const startedAt = performance.now();
    try {
      const combinedRecords: SubqExtractedRecord[] = [];
      const combinedJson: unknown[] = [];
      let totalLatency = 0;
      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalTokens = 0;
      let totalPromptChars = 0;
      let cacheHits = 0;
      let usedModel = aiConfig?.model ?? 'subq-savant-1.4';
      let completedChunks = 0;

      const isTimeoutLikeError = (msg: string): boolean => {
        const lower = msg.toLowerCase();
        return (
          lower.includes('tiempo') ||
          lower.includes('timeout') ||
          lower.includes('504') ||
          lower.includes('502') ||
          lower.includes('abort') ||
          lower.includes('gateway')
        );
      };

      const splitChunkInHalf = (chunk: SubqSheetChunk): [SubqSheetChunk, SubqSheetChunk] | null => {
        const marker = '\nRegistros:\n';
        const markerIdx = chunk.text.indexOf(marker);
        if (markerIdx !== -1) {
          const header = chunk.text.slice(0, markerIdx);
          const bodyLines = chunk.text.slice(markerIdx + marker.length).split('\n').filter(Boolean);
          if (bodyLines.length < 2) return null;
          const mid = Math.ceil(bodyLines.length / 2);
          return [
            {
              text: `${header}${marker}${bodyLines.slice(0, mid).join('\n')}`,
              label: `${chunk.label} [A]`,
              referenceYear: chunk.referenceYear,
              estimatedEvents: Math.max(1, Math.ceil(chunk.estimatedEvents / 2)),
            },
            {
              text: `${header}${marker}${bodyLines.slice(mid).join('\n')}`,
              label: `${chunk.label} [B]`,
              referenceYear: chunk.referenceYear,
              estimatedEvents: Math.max(1, Math.floor(chunk.estimatedEvents / 2)),
            },
          ];
        }
        const rawLines = chunk.text.split('\n').filter(Boolean);
        if (rawLines.length < 4) return null;
        const mid = Math.ceil(rawLines.length / 2);
        return [
          {
            text: rawLines.slice(0, mid).join('\n'),
            label: `${chunk.label} [A]`,
            referenceYear: chunk.referenceYear,
            estimatedEvents: Math.max(1, Math.ceil(chunk.estimatedEvents / 2)),
          },
          {
            text: rawLines.slice(mid).join('\n'),
            label: `${chunk.label} [B]`,
            referenceYear: chunk.referenceYear,
            estimatedEvents: Math.max(1, Math.floor(chunk.estimatedEvents / 2)),
          },
        ];
      };

      const isRateLimitError = (msg: string): boolean => {
        const lower = msg.toLowerCase();
        return lower.includes('429') || lower.includes('rate') || lower.includes('límite');
      };
      const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

      type Bucket = { records: SubqExtractedRecord[]; json: unknown[] };
      const processOneChunk = async (
        chunk: SubqSheetChunk,
        bucket: Bucket,
        depth = 0
      ): Promise<{ ok: true } | { ok: false; error: string }> => {
        if (abortController.signal.aborted) {
          return { ok: false, error: 'Análisis SubQ cancelado por el usuario.' };
        }
        let res = await analyzeWithSubq({
          text: chunk.text,
          sourceType,
          sourceName: chunk.label || sourceName,
          referenceYear: chunk.referenceYear,
        }, abortController.signal);
        for (let attempt = 0; !res.ok && !abortController.signal.aborted && attempt < 3 && isRateLimitError(res.error); attempt++) {
          await sleep(2000 * 2 ** attempt);
          if (abortController.signal.aborted) {
            return { ok: false, error: 'Análisis SubQ cancelado por el usuario.' };
          }
          res = await analyzeWithSubq({
            text: chunk.text,
            sourceType,
            sourceName: chunk.label || sourceName,
            referenceYear: chunk.referenceYear,
          }, abortController.signal);
        }
        if (!res.ok) {
          if (abortController.signal.aborted) {
            return { ok: false, error: 'Análisis SubQ cancelado por el usuario.' };
          }
          if (depth < 3 && isTimeoutLikeError(res.error)) {
            const halves = splitChunkInHalf(chunk);
            if (halves) {
              const first = await processOneChunk(halves[0], bucket, depth + 1);
              if (!first.ok) return first;
              return processOneChunk(halves[1], bucket, depth + 1);
            }
          }
          return { ok: false, error: res.error };
        }
        usedModel = res.data.model;
        totalLatency += res.data.latencyMs;
        totalPromptChars += res.data.promptChars ?? 0;
        if (res.data.cached) cacheHits++;
        if (res.data.usage) {
          totalPromptTokens += res.data.usage.promptTokens ?? 0;
          totalCompletionTokens += res.data.usage.completionTokens ?? 0;
          totalTokens += res.data.usage.totalTokens ?? 0;
        }
        bucket.records.push(...res.data.records);
        bucket.json.push(res.data.rawJson);
        return { ok: true };
      };

      const CONCURRENCY = 3;
      const buckets: Bucket[] = chunks.map(() => ({ records: [], json: [] }));
      const errors: string[] = [];
      let nextIndex = 0;
      let doneCount = 0;
      const updateLabel = () =>
        setProcessingLabel(
          chunks.length > 1
            ? `Analizando con SubQ Savant 1.4 (${doneCount}/${chunks.length} bloques)…`
            : 'Analizando con SubQ Savant 1.4…'
        );
      updateLabel();
      const runWorker = async () => {
        while (!abortController.signal.aborted && nextIndex < chunks.length) {
          const idx = nextIndex++;
          const outcome = await processOneChunk(chunks[idx], buckets[idx]);
          if (outcome.ok) completedChunks++;
          else errors.push(outcome.error);
          doneCount++;
          updateLabel();
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, runWorker));
      if (abortController.signal.aborted) {
        const msg = 'Análisis SubQ cancelado por el usuario.';
        setSubqError(msg);
        return { ok: false, error: msg };
      }
      for (const b of buckets) {
        combinedRecords.push(...b.records);
        combinedJson.push(...b.json);
      }
      if (errors.length > 0) {
        if (combinedRecords.length === 0) {
          setSubqError(errors[0]);
          return { ok: false, error: errors[0] };
        }
        setSubqError(`Se procesaron ${completedChunks}/${chunks.length} bloques (${errors[0]})`);
      }

      if (combinedRecords.length === 0) {
        return { ok: true, count: 0 };
      }

      const parsed = buildSmartRowsFromSubq(
        combinedRecords,
        workers,
        attendance,
        catalog,
        defaultSec || outlookDefaultSection || undefined,
        planning
      );
      const wallClockMs = Math.round(performance.now() - startedAt);
      setAiSession({
        sourceType,
        sourceName,
        rawText: chunks.map(c => c.text).join('\n\n'),
        rows: parsed.rows,
        detectedSection: parsed.detectedSection,
        dominantPeriod: parsed.dominantPeriod,
        aiEngineMeta: {
          engine: 'subq',
          model: usedModel,
          latencyMs: wallClockMs || totalLatency,
          promptChars: totalPromptChars > 0 ? totalPromptChars : undefined,
          cached: completedChunks > 0 && cacheHits === completedChunks,
          usage: totalTokens > 0
            ? { promptTokens: totalPromptTokens, completionTokens: totalCompletionTokens, totalTokens }
            : undefined,
          rawJson: combinedJson.length === 1 ? combinedJson[0] : combinedJson,
        },
      });
      setStep('ai_preview');
      return { ok: true, count: parsed.rows.length };
    } finally {
      if (subqAbortRef.current === abortController) {
        subqAbortRef.current = null;
      }
      setSubqRunning(false);
    }
  }, [analyzeWithSubq, aiConfig?.model, workers, attendance, catalog, outlookDefaultSection, planning]);

  const runSubqOnText = useCallback(async (
    rawText: string,
    sourceType: SupportedSourceType,
    sourceName: string,
    defaultSec?: string
  ): Promise<boolean> => {
    const res = await runSubqChunks(
      [{ text: rawText, label: sourceName, estimatedEvents: 1 }],
      sourceType,
      sourceName,
      defaultSec
    );
    if (!res.ok) {
      showToast(res.error, 'error');
      return false;
    }
    if (res.count === 0) {
      setSubqError('SubQ Savant 1.4 procesó el texto pero no identificó novedades estructuradas.');
      showToast('SubQ Savant 1.4 no detectó registros en el texto.', 'error');
      return false;
    }
    return true;
  }, [runSubqChunks, showToast]);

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
    const tsvSheets = parsePastedTsvMatrixToSheets(outlookText, sections);
    if (tsvSheets) {
      const hybridPlan = prepareTabularHybridForSubq('Pegado_Outlook.tsv', tsvSheets, '');
      if (hybridPlan.useHybridCsvMode && hybridPlan.hybridPromptText) {
        setSubqError(null);
        setSubqRunning(true);
        setIsProcessing(true);
        setProcessingLabel('Normalizando matriz pegada con SubQ Savant 1.4…');
        const abortController = new AbortController();
        subqAbortRef.current = abortController;
        const startedAt = performance.now();
        try {
          const subqRes = await analyzeWithSubq({
            text: hybridPlan.hybridPromptText,
            sourceType: 'OUTLOOK_TEXT',
            sourceName: 'Pegado Matriz Outlook (SubQ Savant 1.4)',
            referenceYear: hybridPlan.referenceYear,
          }, abortController.signal);
          if (abortController.signal.aborted) {
            setSubqError('Análisis SubQ cancelado por el usuario.');
            showToast('Análisis IA cancelado.', 'error');
            return;
          }
          if (subqRes.ok) {
            const parsed = buildSmartRowsFromHybridSubq({
              events: hybridPlan.deterministicEvents,
              codeMap: subqRes.data.codeMap ?? {},
              ambiguousRecords: subqRes.data.records,
              ambiguousEvents: hybridPlan.ambiguousEvents,
              workers,
              attendance,
              catalog,
              defaultSection: hybridPlan.detectedSection || outlookDefaultSection || undefined,
              knownSections: sections,
              planning,
            });
            if (parsed.rows.length > 0) {
              setAiSession({
                sourceType: 'OUTLOOK_TEXT',
                sourceName: 'Pegado Matriz Outlook (SubQ Savant 1.4)',
                rawText: `${hybridPlan.summaryText}\n\n${hybridPlan.hybridPromptText}`,
                rows: parsed.rows,
                detectedSection: parsed.detectedSection ?? hybridPlan.detectedSection,
                dominantPeriod: parsed.dominantPeriod,
                aiEngineMeta: {
                  engine: 'subq',
                  model: subqRes.data.model,
                  latencyMs: Math.round(performance.now() - startedAt) || subqRes.data.latencyMs,
                  promptChars: subqRes.data.promptChars,
                  cached: subqRes.data.cached,
                  usage: subqRes.data.usage,
                  rawJson: subqRes.data.rawJson,
                },
              });
              setStep('ai_preview');
              return;
            }
          } else {
            setSubqError(subqRes.error);
            showToast(`SubQ no respondió (${subqRes.error}); usando motor matricial predeterminado.`, 'error');
          }
        } finally {
          if (subqAbortRef.current === abortController) subqAbortRef.current = null;
          setSubqRunning(false);
          setIsProcessing(false);
        }
      }
      if (runAiOnText(outlookText, 'OUTLOOK_TEXT', 'Pegado Matriz Outlook (Motor local)')) {
        return;
      }
    }
    await runSubqOnText(outlookText, 'OUTLOOK_TEXT', 'Pegado Outlook (SubQ Savant 1.4)');
  };

  /** Regla de prioridad: IA primero si está configurada/habilitada; si no, motor predeterminado local. */
  const handleSmartAnalyzeOutlook = () => {
    if (aiReady) {
      void handleAnalyzeOutlookWithSubq();
    } else {
      handleAnalyzeOutlookPaste();
    }
  };

  const loadTabularPreview = useCallback((extracted: ExtractedFileContent, fileName: string): { ok: boolean; error?: unknown } => {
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
    if (!loaded) return { ok: false, error: lastError };
    setTabularSourceType(extracted.sourceType);
    setTabularFileName(fileName);
    setSheets(extracted.sheets);
    setActiveSheetIdx(chosenIdx);
    setStep('preview');
    return { ok: true };
  }, [applySheetMatrix]);

  const processBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setIsProcessing(true);
    setProcessingLabel(aiReady && preferSubqForFiles ? 'Extrayendo y preparando para IA…' : 'Analizando archivo…');
    try {
      const extracted = await extractFileContent(fileName, buffer);
      setExtractedAttachments(extracted.attachments);
      if (extracted.warnings.length > 0) {
        showToast(extracted.warnings[0], 'error');
      }

      const label = extracted.subject ? `${fileName} (${extracted.subject})` : fileName;

      // Precargar metadata de hojas si existe por si se solicita cambio a editor tabular clásico.
      if (extracted.sheets.length > 0) {
        setTabularSourceType(extracted.sourceType);
        setTabularFileName(fileName);
        setSheets(extracted.sheets);
        setActiveSheetIdx(0);
      } else {
        setSheets([]);
      }

      // 1) SI HAY API KEY CONFIGURADA Y HABILITADA -> ANALIZAR PRIMERO CON IA (SubQ Savant 1.4)
      if (aiReady && preferSubqForFiles) {
        // Planilla estructurada (XLSX/XLS/CSV): modo híbrido CSV + 1 llamada de normalización a SubQ Savant 1.4
        if (extracted.sheets.length > 0) {
          const hybridPlan = prepareTabularHybridForSubq(fileName, extracted.sheets, extracted.text);
          let hybridErrMsg: string | null = null;
          if (hybridPlan.useHybridCsvMode && hybridPlan.hybridPromptText) {
            setSubqError(null);
            setSubqRunning(true);
            setProcessingLabel('Normalizando planilla CSV con SubQ Savant 1.4…');
            const abortController = new AbortController();
            subqAbortRef.current = abortController;
            const startedAt = performance.now();
            try {
              const subqRes = await analyzeWithSubq({
                text: hybridPlan.hybridPromptText,
                sourceType: extracted.sourceType,
                sourceName: label,
                referenceYear: hybridPlan.referenceYear,
              }, abortController.signal);
              if (abortController.signal.aborted) {
                setSubqError('Análisis SubQ cancelado por el usuario.');
                showToast('Análisis IA cancelado.', 'error');
                return;
              }
              if (subqRes.ok) {
                const parsed = buildSmartRowsFromHybridSubq({
                  events: hybridPlan.deterministicEvents,
                  codeMap: subqRes.data.codeMap ?? {},
                  ambiguousRecords: subqRes.data.records,
                  ambiguousEvents: hybridPlan.ambiguousEvents,
                  workers,
                  attendance,
                  catalog,
                  defaultSection: hybridPlan.detectedSection || outlookDefaultSection || undefined,
                  knownSections: sections,
                  planning,
                });
                if (parsed.rows.length > 0) {
                  setAiSession({
                    sourceType: extracted.sourceType,
                    sourceName: label,
                    rawText: `${hybridPlan.summaryText}\n\n${hybridPlan.hybridPromptText}`,
                    rows: parsed.rows,
                    detectedSection: parsed.detectedSection ?? hybridPlan.detectedSection,
                    dominantPeriod: parsed.dominantPeriod,
                    aiEngineMeta: {
                      engine: 'subq',
                      model: subqRes.data.model,
                      latencyMs: Math.round(performance.now() - startedAt) || subqRes.data.latencyMs,
                      promptChars: subqRes.data.promptChars,
                      cached: subqRes.data.cached,
                      usage: subqRes.data.usage,
                      rawJson: subqRes.data.rawJson,
                    },
                  });
                  setStep('ai_preview');
                  return;
                }
              } else {
                hybridErrMsg = subqRes.error;
                setSubqError(subqRes.error);
              }
            } finally {
              if (subqAbortRef.current === abortController) subqAbortRef.current = null;
              setSubqRunning(false);
            }
          } else if (hybridPlan.fallbackChunks.length > 0) {
            const subqRes = await runSubqChunks(hybridPlan.fallbackChunks, extracted.sourceType, label);
            if (!subqRes.ok && subqRes.error.toLowerCase().includes('cancelado')) {
              showToast('Análisis IA cancelado.', 'error');
              return;
            }
            if (subqRes.ok && subqRes.count > 0) {
              return;
            }
            if (!subqRes.ok) hybridErrMsg = subqRes.error;
          }
          // Respaldo controlado al motor tabular predeterminado si SubQ falló o la planilla es nómina sin novedades
          const tabRes = loadTabularPreview(extracted, fileName);
          if (tabRes.ok) {
            showToast(
              hybridErrMsg
                ? `SubQ no respondió (${hybridErrMsg}); usando motor tabular predeterminado.`
                : 'Abierto editor tabular predeterminado sobre la planilla.',
              hybridErrMsg ? 'error' : 'success'
            );
            return;
          }
        } else {
          const serialization = serializeExtractedSheetsForSubq(fileName, extracted.sheets, extracted.text);
          if (serialization.chunks.length > 0) {
            const subqRes = await runSubqChunks(serialization.chunks, extracted.sourceType, label);
            if (subqRes.ok && subqRes.count > 0) {
              return;
            }
            if (extracted.text.trim()) {
              const localOk = runAiOnText(extracted.text, extracted.sourceType, label);
              if (localOk) {
                showToast(
                  subqRes.ok
                    ? 'IA no devolvió registros; usando motor estructural predeterminado.'
                    : `SubQ no respondió (${subqRes.error}); usando motor estructural predeterminado.`,
                  subqRes.ok ? 'success' : 'error'
                );
                return;
              }
            }
            if (!subqRes.ok) {
              throw new Error(subqRes.error);
            }
          }
        }
      }

      // 2) SIN API KEY CONFIGURADA (o IA desactivada) -> MOTOR PREDETERMINADO PRIMERO
      if (extracted.sheets.length > 0) {
        const tabRes = loadTabularPreview(extracted, fileName);
        if (tabRes.ok) return;
        if (!extracted.text.trim()) {
          throw tabRes.error instanceof Error ? tabRes.error : new Error('No se encontraron datos válidos en el archivo.');
        }
      }

      if (extracted.text.trim()) {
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
      setProcessingLabel('Analizando…');
    }
  }, [aiReady, preferSubqForFiles, analyzeWithSubq, workers, attendance, catalog, outlookDefaultSection, planning, runSubqChunks, loadTabularPreview, runAiOnText, showToast]);

  const processFile = useCallback(async (file: File) => {
    if (!/\.(xlsx|xls|csv|pdf|docx|doc|txt|eml|msg)$/i.test(file.name)) {
      showToast('Formatos soportados: .xlsx, .xls, .csv, .pdf, .docx, .doc, .txt, .eml, .msg', 'error');
      return;
    }
    if (file.size > APP_CONFIG.limits.maxImportFileBytes) {
      showToast('El archivo supera los 5 MB.', 'error');
      return;
    }
    try {
      const buffer = await readAsArrayBuffer(file);
      await processBuffer(file.name, buffer);
    } catch (error) {
      logEvent('warn', 'ImportsView', 'processFile', 'Error leyendo bytes del archivo', { err: error });
      showToast(error instanceof Error ? error.message : 'No se pudo leer el archivo desde disco.', 'error');
    }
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

  // Metadatos por hoja: origen probable, período y cantidad de filas para elegir con criterio.
  const sheetOrigins = useMemo(() => sheets.map(sheet => {
    try {
      const prepared = prepareSheet(sheet.matrix, sheet.name);
      return { name: sheet.name, section: prepared.sectionHint, period: prepared.periodHint, rowCount: prepared.rows.length, empty: prepared.rows.length === 0 };
    } catch {
      return { name: sheet.name, section: undefined, period: undefined, rowCount: 0, empty: true };
    }
  }), [sheets]);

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

  const matchSelectableWorkers = useMemo(() => {
    const query = matchWorkerSearch.trim().toLowerCase();
    return workers
      .filter(w => !query || `${w.name} ${w.rut} ${w.section}`.toLowerCase().includes(query))
      .slice(0, 200);
  }, [workers, matchWorkerSearch]);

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
    if (creatingRowId) return;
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

  const missingWorkersToCreate = useMemo(() => {
    if (analysis.kind !== 'attendance') return [];
    const existingRuts = new Set(workers.map(w => cleanRut(w.rut)));
    const map = new Map<string, { name: string; rut: string }>();
    for (const row of analysis.rows) {
      if (row.kind !== 'attendance' || row.workerId) continue;
      const name = row.rawName.trim();
      const rut = row.rawRut.trim();
      const cr = cleanRut(rut);
      if (name.length < 4 || !cr || existingRuts.has(cr) || map.has(cr) || getRutError(rut)) continue;
      map.set(cr, { name, rut: formatRut(rut) });
    }
    return [...map.values()];
  }, [analysis, workers]);

  const handleQuickCreateAllMissingWorkers = async () => {
    if (creatingRowId || missingWorkersToCreate.length === 0) return;
    setCreatingRowId('batch');
    try {
      const targetSection = sectionHint ?? sections[0] ?? 'Sin Sección';
      const today = formatDateKey(new Date());
      const created = await importWorkers(
        missingWorkersToCreate.map(w => ({
          name: w.name,
          rut: w.rut,
          section: targetSection,
          jobTitle: 'Importado',
          hireDate: today,
          shift: 'Mañana',
          active: true,
        }))
      );
      if (created > 0) {
        showToast(`${created} trabajador(es) creado(s) y vinculado(s) automáticamente.`, 'success');
      } else {
        showToast('No se pudieron crear los trabajadores faltantes.', 'error');
      }
    } finally {
      setCreatingRowId(null);
    }
  };

  const openMatchReview = async () => {
    if (!authToken) {
      showToast('La revisión de coincidencias requiere conexión con el servidor.', 'error');
      return;
    }
    const candidates = analysis.rows
      .filter(row => row.rawRut?.trim() || row.rawName?.trim())
      .map(row => ({
        key: row.id,
        rut: row.rawRut?.trim() || undefined,
        name: row.rawName?.trim() || undefined,
        section: row.kind === 'worker' ? row.rawSection : undefined,
        dateKey: row.kind === 'attendance' ? row.dateKey : undefined,
      }));
    if (candidates.length === 0) {
      showToast('No hay filas con RUT o nombre para comparar.', 'error');
      return;
    }
    setMatchOpen(true);
    setMatchLoading(true);
    setMatchPreview(null);
    setMatchSelected(new Set());
    setMatchWorkerSearch('');
    try {
      const preview = await previewImportMatchesApi(authToken, candidates);
      setMatchPreview(preview);
      const defaults: Record<string, MatchResolution> = {};
      for (const item of preview.results) {
        if (!item.key) continue;
        defaults[item.key] = item.classification === 'EXACT_RUT' && item.suggestedWorkerId
          ? { action: 'ASSIGN', workerId: item.suggestedWorkerId }
          : { action: 'PENDING', workerId: item.suggestedWorkerId ?? undefined };
      }
      setMatchResolutions(defaults);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudieron comparar las coincidencias.', 'error');
      setMatchOpen(false);
    } finally {
      setMatchLoading(false);
    }
  };

  const setMatchResolution = (key: string, patch: Partial<MatchResolution>) => {
    setMatchResolutions(prev => ({ ...prev, [key]: { ...(prev[key] ?? { action: 'PENDING' }), ...patch } }));
  };

  const applyMatchBulk = (action: MatchAction) => {
    if (matchSelected.size === 0) return;
    if ((action === 'ASSIGN' || action === 'REACTIVATE') && !matchBulkWorkerId) {
      showToast('Selecciona un trabajador para la acción masiva.', 'error');
      return;
    }
    setMatchResolutions(prev => {
      const next = { ...prev };
      for (const key of matchSelected) {
        next[key] = { action, workerId: action === 'ASSIGN' || action === 'REACTIVATE' ? matchBulkWorkerId : next[key]?.workerId };
      }
      return next;
    });
    if (action === 'REACTIVATE') {
      setMatchReactivationIds(prev => new Set([...prev, matchBulkWorkerId]));
    }
  };

  const applyMatchResolutions = async () => {
    if (!matchPreview) return;
    const byKey = new Map(matchPreview.results.filter(item => item.key).map(item => [item.key!, item]));
    const assignments = new Map<string, string>();
    const exclusions = new Set<string>();
    const creations = new Map<string, { name: string; rut: string; section: string }>();
    const reactivations = new Set(matchReactivationIds);

    for (const [key, resolution] of Object.entries(matchResolutions)) {
      if (!resolution || resolution.action === 'PENDING') continue;
      const item = byKey.get(key);
      const workerId = resolution.workerId ?? item?.suggestedWorkerId ?? undefined;
      if (resolution.action === 'ASSIGN' || resolution.action === 'REACTIVATE' || resolution.action === 'KEEP_IMPORTED') {
        if (workerId) assignments.set(key, workerId);
        if (resolution.action === 'REACTIVATE' && workerId) reactivations.add(workerId);
      } else if (resolution.action === 'EXCLUDE' || resolution.action === 'KEEP_EXISTING') {
        exclusions.add(key);
      } else if (resolution.action === 'CREATE' && item) {
        const rut = item.imported.rut?.trim() ?? '';
        const name = item.imported.name?.trim() ?? '';
        if (name.length >= 4 && rut && !getRutError(rut)) {
          creations.set(cleanRut(rut), { name, rut: formatRut(rut), section: item.imported.section?.trim() || sectionHint || sections[0] || 'Sin Sección' });
        }
      }
    }

    const source = step === 'unimported' ? unimportedRows : editedRows ?? baseAnalysis.rows;
    const next = source
      .filter(row => !exclusions.has(row.id))
      .map(row => {
        const workerId = assignments.get(row.id);
        if (!workerId || row.kind !== 'attendance') return row;
        return { ...row, workerId, workerName: workers.find(w => w.id === workerId)?.name ?? row.workerName };
      });
    if (step === 'unimported') setUnimportedRows(next);
    else setEditedRows(next);
    setMatchReactivationIds(reactivations);

    if (creations.size > 0) {
      const applied = await importWorkers([...creations.values()].map(c => ({
        name: c.name,
        rut: c.rut,
        section: c.section,
        jobTitle: 'Importado',
        hireDate: formatDateKey(new Date()),
        shift: 'Mañana' as const,
        active: true,
      })));
      if (applied === 0) showToast('No se pudieron crear los trabajadores seleccionados.', 'error');
    }

    setMatchOpen(false);
    showToast(
      [
        `${assignments.size} fila(s) asociadas`,
        exclusions.size ? `${exclusions.size} excluidas` : '',
        creations.size ? `${creations.size} trabajador(es) nuevo(s)` : '',
        reactivations.size ? `${reactivations.size} reactivación(es) autorizadas` : '',
      ].filter(Boolean).join(' · ') + '.',
      'success'
    );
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
          reactivateWorkerIds: [...matchReactivationIds],
          records: valid.map(row => {
            const official = resolveOfficialImportCode(row.rawStatus, row.parsedStatus!, row.rawComment);
            return {
              workerId: row.workerId!,
              dateKey: row.dateKey!,
              status: row.parsedStatus!,
              typeCode: row.typeCode ?? official.typeCode,
              section: workerSectionById.get(row.workerId!),
              reason: row.rawStatus,
              comment: buildImportComment(row.parsedStatus!, row.rawStatus, row.rawComment),
            };
          }),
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
    triggerBlobDownload(blob, 'errores_import.csv');
    if (authToken) {
      void recordExportAuditApi(authToken, {
        format: 'CSV',
        module: 'ImportacionTabular',
        scope: step,
        fileName: 'errores_import.csv',
        rowCount: lines.length,
      });
    }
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
      <div className="max-w-7xl mx-auto animate-fadeIn min-h-[520px] lg:h-[calc(100vh-140px)] flex flex-col">
        {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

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
          onSwitchToTabular={sheets.length > 0 ? () => {
            for (let i = 0; i < sheets.length; i++) {
              try {
                applySheetMatrix(sheets[i].matrix, sheets[i].name);
                setActiveSheetIdx(i);
                setStep('preview');
                return;
              } catch { /* intentar siguiente hoja */ }
            }
            showToast('No se pudo abrir la planilla en modo tabular.', 'error');
          } : undefined}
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
      <div className="max-w-7xl mx-auto animate-fadeIn space-y-6 pb-10">
        {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

        <ConfirmationModal
          isOpen={!!rollbackTargetId}
          title="Revertir importación (Rollback)"
          message="Esta acción restaurará las marcas previas a la importación y eliminará los registros nuevos de este lote en una transacción segura. ¿Deseas continuar?"
          confirmText="Sí, revertir lote"
          type="warning"
          isLoading={isRollingBack}
          onConfirm={() => void handleRollback()}
          onCancel={() => { if (!isRollingBack) setRollbackTargetId(null); }}
        />

        <ConfirmationModal
          isOpen={pendingConfirm === 'clear_unimported'}
          title="Descartar registros pendientes"
          message={`¿Deseas descartar los ${unimportedRows.length} registro(s) pendientes de corrección? Esta acción limpia únicamente la cola temporal de importación.`}
          confirmText="Sí, descartar"
          cancelText="Conservar"
          type="warning"
          onConfirm={() => {
            clearUnimportedRows();
            setPendingConfirm(null);
          }}
          onCancel={() => setPendingConfirm(null)}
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
              <Button size="sm" variant="secondary" onClick={() => setPendingConfirm('clear_unimported')}>Descartar</Button>
              <Button size="sm" onClick={() => setStep('unimported')}>Editar no importados ({unimportedRows.length})</Button>
            </div>
          </div>
        )}

        {/* Modalidades */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-2xl font-black dark:text-white">Importador Inteligente Outlook &amp; Archivos</h2>
            <p className="text-sm text-slate-500">Procesa correos pegados de Outlook, tablas Excel/CSV, PDF, Word y correos .eml/.msg con validación IA y rollback transaccional.</p>
          </div>
          <div className="inline-flex flex-wrap sm:flex-nowrap items-center bg-slate-100 dark:bg-gray-800 p-1 rounded-xl border border-slate-200 dark:border-gray-700 shrink-0 self-start lg:self-auto">
            <button
              type="button"
              onClick={() => setUploadTab('files')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${uploadTab === 'files' ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-white shadow-xs' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <Icon name="upload" className="w-4 h-4" /> Archivos y planillas
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('outlook')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${uploadTab === 'outlook' ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-white shadow-xs' : 'text-slate-500 hover:text-slate-700'}`}
            >
              <Icon name="mail" className="w-4 h-4" /> Correo Outlook
            </button>
            <button
              type="button"
              onClick={() => setUploadTab('history')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${uploadTab === 'history' ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-white shadow-xs' : 'text-slate-500 hover:text-slate-700'}`}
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
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-gray-700">
              <div className="flex items-center gap-2 text-xs">
                <Badge color={aiReady ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}>
                  {aiReady
                    ? `Prioridad IA: SubQ ${aiConfig?.model ?? 'subq-savant-1.4'} (${aiConfig?.keyHint})`
                    : 'Sin API Key IA — usará motor predeterminado local'}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
                <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => { setOutlookText(''); setSubqError(null); }} disabled={!outlookText || subqRunning}>
                  Limpiar
                </Button>
                {subqRunning && (
                  <Button size="sm" variant="danger" className="whitespace-nowrap" onClick={cancelSubqAnalysis}>
                    Cancelar análisis IA
                  </Button>
                )}
                {aiReady && (
                  <Button size="sm" variant="soft" className="whitespace-nowrap" onClick={handleAnalyzeOutlookPaste} disabled={subqRunning}>
                    Motor predeterminado
                  </Button>
                )}
                <Button
                  size="sm"
                  className="whitespace-nowrap"
                  onClick={handleSmartAnalyzeOutlook}
                  isLoading={subqRunning}
                  icon={aiReady ? 'sparkles' : 'check'}
                >
                  {aiReady ? 'Analizar con SubQ Savant 1.4' : 'Analizar (Motor predeterminado)'}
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
                {aiReady ? (
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300 mb-4 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferSubqForFiles}
                      onChange={e => setPreferSubqForFiles(e.target.checked)}
                    />
                    Analizar primero con SubQ Savant 1.4 ({aiConfig?.keyHint}) antes del motor predeterminado
                  </label>
                ) : (
                  <p className="text-xs font-semibold text-slate-500 mb-4">
                    Sin API Key IA activa: los archivos se analizarán automáticamente con el motor predeterminado local.
                  </p>
                )}
                <p className="text-xs text-slate-400 mb-6">Máx. 5 MB · Detección de hojas, encabezados, tablas, correos y adjuntos</p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <label className={isProcessing ? 'cursor-wait inline-block' : 'cursor-pointer inline-block'}>
                    <input type="file" className="hidden" disabled={isProcessing} accept=".xlsx,.xls,.csv,.pdf,.docx,.doc,.txt,.eml,.msg" onChange={handleFileChange} />
                    <span className={`inline-block px-6 py-3 rounded-xl font-bold text-white transition-colors shadow-lg shadow-indigo-500/30 ${isProcessing ? 'bg-indigo-400 cursor-wait' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
                      {isProcessing ? processingLabel : 'Seleccionar archivo'}
                    </span>
                  </label>
                  {subqRunning && (
                    <Button size="sm" variant="danger" onClick={cancelSubqAnalysis}>
                      Cancelar análisis IA
                    </Button>
                  )}
                </div>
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
                      disabled={isProcessing}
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
                        <Badge tone={b.status === 'ROLLED_BACK' ? 'neutral' : 'success'}>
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
  const tabularPageSize = 50;
  const tabularTotalPages = Math.max(1, Math.ceil(displayedRows.length / tabularPageSize));
  const safeTabularPage = Math.min(tabularPage, tabularTotalPages);
  const pagedDisplayedRows = displayedRows.slice((safeTabularPage - 1) * tabularPageSize, safeTabularPage * tabularPageSize);

  return (
    <div className="max-w-7xl mx-auto animate-fadeIn min-h-[520px] lg:h-[calc(100vh-140px)] flex flex-col">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      <datalist id="import-sections-list">
        {sections.map(s => <option key={s} value={s} />)}
      </datalist>

      <BaseModal
        isOpen={matchOpen}
        onClose={() => { if (!matchLoading) setMatchOpen(false); }}
        title="Revisión de coincidencias y asignación"
        maxWidthClass="max-w-6xl"
      >
        {matchLoading ? (
          <div className="py-10 text-center text-sm text-slate-500">Comparando filas con trabajadores existentes…</div>
        ) : matchPreview ? (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(MATCH_LABELS).map(([key, label]) => (
                <Badge key={key} color={key === 'TOTAL' ? 'bg-slate-800 text-white border-slate-800' : undefined} tone={key === 'TOTAL' ? undefined : MATCH_BADGE_TONE[key] ?? 'neutral'}>
                  {label}: {matchPreview.summary[key as keyof typeof matchPreview.summary] ?? 0}
                </Badge>
              ))}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              El RUT es el identificador prioritario. Una coincidencia por nombre <strong>no confirma identidad</strong>: revisa los datos lado a lado antes de asociar. Los registros excluidos o rechazados no se insertarán.
            </p>

            <div className="rounded-2xl border border-slate-200 dark:border-gray-700 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-slate-600 dark:text-slate-300">Seleccionados: {matchSelected.size}</span>
                <Button size="sm" variant="ghost" onClick={() => setMatchSelected(new Set(matchPreview.results.map(r => r.key).filter((k): k is string => !!k)))}>Seleccionar todos</Button>
                <Button size="sm" variant="ghost" onClick={() => setMatchSelected(new Set())}>Deseleccionar</Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Acción masiva de coincidencias"
                  value={matchBulkAction}
                  onChange={e => setMatchBulkAction(e.target.value as MatchAction)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                >
                  <option value="ASSIGN">Asociar con trabajador existente</option>
                  <option value="REACTIVATE">Reactivar trabajador inactivo</option>
                  <option value="CREATE">Crear trabajador nuevo</option>
                  <option value="EXCLUDE">Excluir de la importación</option>
                  <option value="KEEP_EXISTING">Conservar registro existente</option>
                  <option value="KEEP_IMPORTED">Conservar registro importado</option>
                </select>
                {(matchBulkAction === 'ASSIGN' || matchBulkAction === 'REACTIVATE') && (
                  <>
                    <input
                      value={matchWorkerSearch}
                      onChange={e => setMatchWorkerSearch(e.target.value)}
                      placeholder="Buscar por RUT, nombre o sección…"
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                    />
                    <select
                      aria-label="Trabajador para acción masiva"
                      value={matchBulkWorkerId}
                      onChange={e => setMatchBulkWorkerId(e.target.value)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold max-w-[280px]"
                    >
                      <option value="">Trabajador…</option>
                      {matchSelectableWorkers.map(w => (
                        <option key={w.id} value={w.id}>{w.name} · {w.rut}{w.active ? '' : ' (inactivo)'}</option>
                      ))}
                    </select>
                  </>
                )}
                <Button size="sm" variant="secondary" disabled={matchSelected.size === 0} onClick={() => applyMatchBulk(matchBulkAction)}>
                  Aplicar a seleccionados
                </Button>
              </div>
            </div>

            <div className="max-h-[42vh] overflow-auto rounded-xl border border-slate-200 dark:border-gray-700">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-gray-900 text-left text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="p-2 w-8"></th>
                    <th className="p-2">Clasificación</th>
                    <th className="p-2">Importado</th>
                    <th className="p-2">Existente / sugerencia</th>
                    <th className="p-2">Motivo y acción recomendada</th>
                    <th className="p-2 min-w-[220px]">Resolución</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-800">
                  {matchPreview.results.map(item => {
                    const key = item.key ?? '';
                    const resolution: MatchResolution = matchResolutions[key] ?? { action: 'PENDING' };
                    const selected = matchSelected.has(key);
                    const optionWorkers: Array<{ id: string; name: string; rut: string; active: boolean }> = [...matchSelectableWorkers];
                    for (const candidate of [item.suggestedWorker, ...item.alternativeWorkers]) {
                      if (candidate && !optionWorkers.some(w => w.id === candidate.id)) optionWorkers.unshift(candidate);
                    }
                    return (
                      <tr key={key || `${item.imported.rut}-${item.imported.name}`} className={selected ? 'bg-sky-50/60 dark:bg-sky-900/10' : ''}>
                        <td className="p-2 align-top">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => setMatchSelected(prev => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key); else next.add(key);
                              return next;
                            })}
                          />
                        </td>
                        <td className="p-2 align-top">
                          <Badge tone={MATCH_BADGE_TONE[item.classification] ?? 'neutral'}>
                            {MATCH_LABELS[item.classification] ?? item.classification}
                          </Badge>
                          {item.similarity !== null && (
                            <div className="mt-1 text-[10px] text-slate-500">Similitud {Math.round(item.similarity * 100)}%</div>
                          )}
                        </td>
                        <td className="p-2 align-top">
                          <div className="font-mono font-bold text-slate-800 dark:text-white">{item.imported.rut || 'Sin RUT'}</div>
                          <div className="font-semibold text-slate-700 dark:text-slate-200">{item.imported.name || 'Sin nombre'}</div>
                          {item.imported.section && <div className="text-[10px] text-slate-500">{item.imported.section}</div>}
                          {item.imported.dateKey && <div className="text-[10px] text-slate-500">{item.imported.dateKey}</div>}
                        </td>
                        <td className="p-2 align-top">
                          {item.suggestedWorker ? (
                            <>
                              <div className="font-mono font-bold text-slate-800 dark:text-white">{item.suggestedWorker.rut}</div>
                              <div className="font-semibold text-slate-700 dark:text-slate-200">{item.suggestedWorker.name}</div>
                              <div className="mt-0.5">
                                <Badge tone={item.suggestedWorker.active ? 'active' : 'inactive'}>
                                  {item.suggestedWorker.active ? 'Activo' : 'Inactivo'}
                                </Badge>
                              </div>
                            </>
                          ) : <span className="text-slate-400">Sin coincidencia</span>}
                          {item.alternativeWorkers.length > 0 && (
                            <div className="mt-1 text-[10px] text-amber-700 dark:text-amber-300">
                              {item.alternativeWorkers.length} alternativa(s): {item.alternativeWorkers.slice(0, 2).map(w => w.name).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="p-2 align-top">
                          <div className="text-slate-700 dark:text-slate-200">{item.reason}</div>
                          <div className="mt-1 text-[10px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">{item.recommendedAction}</div>
                        </td>
                        <td className="p-2 align-top space-y-1.5">
                          <select
                            aria-label="Acción de la fila"
                            value={resolution.action}
                            onChange={e => {
                              const action = e.target.value as MatchAction;
                              setMatchResolution(key, {
                                action,
                                workerId: action === 'ASSIGN' || action === 'REACTIVATE'
                                  ? resolution.workerId ?? item.suggestedWorkerId ?? ''
                                  : undefined,
                              });
                            }}
                            className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-semibold"
                          >
                            <option value="PENDING">Pendiente…</option>
                            <option value="ASSIGN">Asociar existente</option>
                            <option value="REACTIVATE">Reactivar inactivo</option>
                            <option value="CREATE">Crear nuevo</option>
                            <option value="EXCLUDE">Excluir</option>
                            <option value="KEEP_EXISTING">Conservar existente</option>
                            <option value="KEEP_IMPORTED">Conservar importado</option>
                          </select>
                          {(resolution.action === 'ASSIGN' || resolution.action === 'REACTIVATE') && (
                            <select
                              aria-label="Trabajador asignado"
                              value={resolution.workerId ?? ''}
                              onChange={e => setMatchResolution(key, { workerId: e.target.value })}
                              className="w-full px-2 py-1 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900"
                            >
                              <option value="">Trabajador…</option>
                              {optionWorkers.map(w => (
                                <option key={w.id} value={w.id}>{w.name} · {w.rut}{w.active ? '' : ' (inactivo)'}</option>
                              ))}
                            </select>
                          )}
                          {resolution.action === 'REACTIVATE' && (
                            <div className="text-[10px] font-bold text-violet-700 dark:text-violet-300">Requiere autorización: se reactivará al confirmar.</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-500">
                {matchReactivationIds.size > 0
                  ? `${matchReactivationIds.size} trabajador(es) inactivo(s) serán reactivados al confirmar la importación.`
                  : 'Ninguna reactivación autorizada.'}
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setMatchOpen(false)}>Cancelar</Button>
                <Button
                  variant="primary"
                  disabled={Object.values(matchResolutions).every(r => r.action === 'PENDING')}
                  onClick={() => void applyMatchResolutions()}
                >
                  Aplicar resoluciones
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </BaseModal>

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

      <ConfirmationModal
        isOpen={pendingConfirm === 'clear_unimported'}
        title="Descartar registros pendientes"
        message={`¿Deseas limpiar los ${unimportedRows.length} registro(s) pendientes sin importar?`}
        confirmText="Sí, limpiar"
        cancelText="Seguir editando"
        type="warning"
        onConfirm={() => {
          clearUnimportedRows();
          setPendingConfirm(null);
          resetFlow();
        }}
        onCancel={() => setPendingConfirm(null)}
      />

      <ConfirmationModal
        isOpen={pendingConfirm === 'confirm_tabular'}
        title="Confirmar importación tabular"
        message={`Se guardarán ${analysis.valid} registro(s) válido(s)${analysis.error > 0 ? ` y ${analysis.error} fila(s) con error quedarán en la bandeja de pendientes para corrección manual` : ''}. ¿Deseas continuar?`}
        confirmText="Confirmar e importar"
        cancelText="Seguir revisando"
        type="info"
        isLoading={isSubmitting}
        onConfirm={() => {
          void confirmImport().finally(() => setPendingConfirm(null));
        }}
        onCancel={() => { if (!isSubmitting) setPendingConfirm(null); }}
      />

      <div className="surface-card p-4 mb-4 space-y-3">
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
                  {sheets.map((s, idx) => {
                    const origin = sheetOrigins[idx];
                    const details = origin?.empty
                      ? 'hoja vacía'
                      : [origin?.section, origin?.period ? `${origin.period.month}/${origin.period.year}` : undefined, `${origin?.rowCount ?? 0} filas`].filter(Boolean).join(' · ');
                    return <option key={idx} value={idx}>{s.name}{details ? ` — ${details}` : ''}</option>;
                  })}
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
          <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50/70 dark:bg-gray-900/40">
            <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Origen detectado:</span>
            <Badge tone={sectionHint ? 'info' : 'warning'}>
              {sectionHint ?? 'Sin certeza'}
            </Badge>
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-500 ml-auto">
              Corregir sección:
              <select
                aria-label="Corregir sección de origen"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-xs font-normal max-w-[16rem]"
                value={sectionHint ?? ''}
                onChange={e => setSectionHint(e.target.value || undefined)}
              >
                <option value="">Sin sección / detectar automático</option>
                {sectionHint && !sections.includes(sectionHint) && <option value={sectionHint}>{sectionHint} (detectada)</option>}
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            {!sectionHint && (
              <span className="text-[11px] text-amber-700 dark:text-amber-300 w-full">
                El origen no pudo identificarse con certeza. Selecciona la sección antes de confirmar para no importar datos en la tabla equivocada.
              </span>
            )}
          </div>
        )}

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
            onClick={() => { setStatusFilter('all'); setTabularPage(1); }}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${statusFilter === 'all' ? 'bg-slate-800 text-white border-slate-800 dark:bg-white dark:text-slate-900' : 'border-slate-200 text-slate-600 dark:border-gray-700 dark:text-gray-300'}`}
          >
            Todas ({analysis.rows.length})
          </button>
          <button
            type="button"
            onClick={() => { setStatusFilter('valid'); setTabularPage(1); }}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${statusFilter === 'valid' ? 'bg-emerald-600 text-white border-emerald-600' : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-300'}`}
          >
            Válidas ({analysis.valid})
          </button>
          <button
            type="button"
            onClick={() => { setStatusFilter('error'); setTabularPage(1); }}
            className={`px-3 py-1 rounded-full text-xs font-bold border ${statusFilter === 'error' ? 'bg-red-600 text-white border-red-600' : 'border-red-200 bg-red-50 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'}`}
          >
            Con error ({analysis.error})
          </button>

          {missingWorkersToCreate.length > 0 && (
            <Button
              size="sm"
              variant="soft"
              icon="users"
              isLoading={creatingRowId === 'batch'}
              disabled={Boolean(creatingRowId)}
              onClick={() => void handleQuickCreateAllMissingWorkers()}
              className="whitespace-nowrap"
            >
              Crear {missingWorkersToCreate.length} trabajador{missingWorkersToCreate.length === 1 ? '' : 'es'} faltante{missingWorkersToCreate.length === 1 ? '' : 's'}
            </Button>
          )}

          {analysis.error > 0 && (
            <button onClick={downloadLog} className="ml-auto text-xs font-bold text-red-600 hover:underline whitespace-nowrap">
              Descargar {analysis.error} error(es) CSV
            </button>
          )}
        </div>
      </div>

      <div className="surface-card flex-1 overflow-hidden flex flex-col">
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
              {pagedDisplayedRows.map(row => (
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
                          value={row.rawShift === 'Noche' ? 'Noche' : row.rawShift === 'Tarde' ? 'Tarde' : 'Mañana'}
                          onChange={e => updateRowInActiveList(row.id, cur => (cur.kind === 'worker' ? { ...cur, rawShift: e.target.value } : cur))}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white"
                        >
                          <option value="Mañana">Mañana</option>
                          <option value="Tarde">Tarde</option>
                          <option value="Noche">Noche</option>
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
                            <option key={st} value={st}>{statusLabel(st)}</option>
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
                      ? <Badge tone="success">Válida</Badge>
                      : <Badge tone="danger">Error</Badge>}
                  </td>

                  <td className="p-2 text-red-600 dark:text-red-400">
                    <div>{row.errors.join(', ')}</div>
                    {row.kind === 'attendance' && !row.workerId && (
                      <button
                        type="button"
                        disabled={Boolean(creatingRowId)}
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
          {tabularTotalPages > 1 && (
            <div className="p-3 bg-slate-50/70 dark:bg-gray-900/40 border-t border-slate-100 dark:border-gray-700 flex items-center justify-between text-xs text-slate-500">
              <span>
                Mostrando {(safeTabularPage - 1) * tabularPageSize + 1}–{Math.min(safeTabularPage * tabularPageSize, displayedRows.length)} de {displayedRows.length} filas (Página {safeTabularPage} de {tabularTotalPages})
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={safeTabularPage <= 1} onClick={() => setTabularPage(p => Math.max(1, p - 1))}>Anterior</Button>
                <Button size="sm" variant="secondary" disabled={safeTabularPage >= tabularTotalPages} onClick={() => setTabularPage(p => Math.min(tabularTotalPages, p + 1))}>Siguiente</Button>
              </div>
            </div>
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
            <Button variant="secondary" onClick={() => setPendingConfirm('clear_unimported')} disabled={isSubmitting}>Limpiar pendientes</Button>
          ) : (
            <Button variant="secondary" onClick={resetFlow} disabled={isSubmitting}>Cancelar</Button>
          )}
          <Button
            variant="secondary"
            onClick={() => void openMatchReview()}
            disabled={!authToken || analysis.rows.length === 0 || isSubmitting}
          >
            Revisar coincidencias
          </Button>
          <Button
            onClick={() => setPendingConfirm('confirm_tabular')}
            isLoading={isSubmitting}
            disabled={analysis.valid === 0 || isSubmitting}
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
