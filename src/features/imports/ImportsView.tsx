import React, { useCallback, useMemo, useState } from 'react';
import { readSheet } from 'read-excel-file/universal-single-thread';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, Icon, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG } from '../../config/appConfig';
import { useToast } from '../../hooks/useToast';
import { logEvent } from '../../utils/logger';
import {
  AttendanceImportRow, ColumnMapping, ImportField, ImportMode,
  NO_COLUMN, WorkerImportRow,
  analyzeRows, buildImportComment, dateColumnsOf, guessMapping, parseCsv, prepareSheet,
  statusLabel, suggestMode,
} from './importParser';

const readAsText = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.readAsText(file, 'UTF-8');
  });

const normalizeXlsxCell = (value: unknown): unknown => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // read-excel-file devuelve fechas de Excel en medianoche UTC+0; convertir en UTC evita desfase en UTC-3.
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return value ?? '';
};

const escapeCsvCell = (value: unknown): string => {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

const FIELD_LABELS: Record<ImportField, string> = {
  name: 'Nombre',
  rut: 'RUT',
  section: 'Sección',
  date: 'Fecha / día',
  status: 'Tipo / estado',
};

export const ImportsView = () => {
  const { importWorkers, workers, bulkMarkAttendance } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const [dragActive, setDragActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [step, setStep] = useState<'upload' | 'preview'>('upload');
  const [showResultModal, setShowResultModal] = useState(false);
  const [result, setResult] = useState<{ applied: number; kind: ImportMode } | null>(null);

  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [headerRowIndex, setHeaderRowIndex] = useState(0);
  const [mapping, setMapping] = useState<ColumnMapping>({ name: NO_COLUMN, rut: NO_COLUMN, section: NO_COLUMN, date: NO_COLUMN, status: NO_COLUMN });
  const [mode, setMode] = useState<ImportMode>('workers');

  const resetFlow = useCallback(() => {
    setStep('upload');
    setHeaders([]);
    setRows([]);
    setHeaderRowIndex(0);
    setMapping({ name: NO_COLUMN, rut: NO_COLUMN, section: NO_COLUMN, date: NO_COLUMN, status: NO_COLUMN });
    setResult(null);
    setShowResultModal(false);
  }, []);

  const processFile = useCallback(async (file: File) => {
    if (/\.xls$/i.test(file.name)) {
      showToast('El formato antiguo .xls no es soportado por seguridad. Guarda la planilla como .xlsx o .csv.', 'error');
      return;
    }
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      showToast('Formatos soportados: .xlsx y .csv', 'error');
      return;
    }
    if (file.size > APP_CONFIG.limits.maxImportFileBytes) {
      showToast('El archivo supera los 5 MB.', 'error');
      return;
    }

    setIsProcessing(true);
    try {
      let matrix: unknown[][];
      if (/\.csv$/i.test(file.name)) {
        matrix = parseCsv(await readAsText(file));
      } else {
        const sheetRows = await readSheet(file);
        if (!sheetRows.length) throw new Error('El archivo no contiene hojas de datos.');
        matrix = sheetRows.map(row => row.map(normalizeXlsxCell));
      }

      const { headers: detectedHeaders, rows: body, headerRowIndex: detectedHeaderRow } = prepareSheet(matrix);
      if (body.length > APP_CONFIG.limits.maxImportRows) {
        throw new Error(`Máximo ${APP_CONFIG.limits.maxImportRows.toLocaleString('es-CL')} filas por archivo.`);
      }

      const detectedMapping = guessMapping(detectedHeaders);
      setHeaders(detectedHeaders);
      setRows(body);
      setHeaderRowIndex(detectedHeaderRow);
      setMapping(detectedMapping);
      setMode(suggestMode(detectedMapping, detectedHeaders));
      setStep('preview');
    } catch (error) {
      logEvent('warn', 'ImportsView', 'processFile', 'Error leyendo archivo de importación', { err: error });
      showToast(error instanceof Error ? error.message : 'No se pudo leer el archivo.', 'error');
    } finally {
      setIsProcessing(false);
    }
  }, [showToast]);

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

  const analysis = useMemo(
    () => analyzeRows({ headers, rows, mapping, mode, workers, headerRowIndex }),
    [headers, rows, mapping, mode, workers, headerRowIndex]
  );

  const setField = (field: ImportField, value: number) => setMapping(prev => ({ ...prev, [field]: value }));

  const confirmImport = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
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
        setResult({ applied, kind: 'workers' });
      } else {
        const valid = analysis.rows.filter(
          (row): row is AttendanceImportRow =>
            row.status === 'valid' && !!row.workerId && !!row.dateKey && !!row.parsedStatus
        );
        if (!valid.length) return;
        const applied = await bulkMarkAttendance(
          valid.map(row => ({
            workerId: row.workerId!,
            dateKey: row.dateKey!,
            status: row.parsedStatus!,
            comment: buildImportComment(row.parsedStatus!, row.rawStatus),
          }))
        );
        if (applied === 0) {
          showToast('No se pudieron aplicar los registros de asistencia.', 'error');
          return;
        }
        setResult({ applied, kind: 'attendance' });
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
      header = 'Fila,Nombre,RUT,Errores';
      lines = analysis.rows
        .filter(row => row.status === 'error')
        .map(row => [row.index, escapeCsvCell(row.rawName), escapeCsvCell(row.rawRut), escapeCsvCell(row.errors.join('; '))].join(','));
    } else {
      header = 'Fila,Nombre,RUT,Fecha,Tipo,Errores';
      lines = analysis.rows
        .filter(row => row.status === 'error')
        .map(row => [
          row.index,
          escapeCsvCell(row.rawName),
          escapeCsvCell(row.rawRut),
          escapeCsvCell(row.rawDate),
          escapeCsvCell(row.rawStatus),
          escapeCsvCell(row.errors.join('; ')),
        ].join(','));
    }
    const blob = new Blob([`${header}\n${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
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
        value={mapping[field]}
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

  if (step === 'upload') {
    return (
      <div className="p-6 max-w-4xl mx-auto animate-fadeIn">
        {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}
        <Card className={`p-10 text-center border-2 border-dashed transition-all ${dragActive ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20' : 'border-slate-300 dark:border-gray-700'}`}>
          <div onDragEnter={handleDrag} onDragLeave={handleDrag} onDragOver={handleDrag} onDrop={handleDrop} className="py-12">
            <Icon name="upload" className="w-16 h-16 mx-auto text-indigo-500 mb-4" />
            <h3 className="text-2xl font-bold dark:text-white">Importación inteligente</h3>
            <p className="text-slate-500 my-3 max-w-xl mx-auto">
              Sube un Excel o CSV y el sistema <span className="font-semibold text-slate-700 dark:text-slate-200">detecta automáticamente</span> las columnas
              (nombre, RUT, fecha, tipo de ausencia). Podrás revisar y ajustar el mapeo antes de importar.
            </p>
            <p className="text-xs text-slate-400 mb-6">Formatos: .xlsx, .csv · máx. 5 MB</p>
            <label className="cursor-pointer inline-block">
              <input type="file" className="hidden" accept=".xlsx,.csv" onChange={handleFileChange} />
              <span className={`inline-block px-6 py-3 rounded-xl font-bold text-white transition-colors shadow-lg shadow-indigo-500/30 ${isProcessing ? 'bg-indigo-400 cursor-wait' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
                {isProcessing ? 'Analizando…' : 'Seleccionar archivo'}
              </span>
            </label>
          </div>
        </Card>
      </div>
    );
  }

  const wideColumns = analysis.kind === 'attendance' && analysis.wideFormat ? dateColumnsOf(headers).length : 0;

  return (
    <div className="p-6 max-w-6xl mx-auto animate-fadeIn h-[calc(100vh-100px)] flex flex-col">
      {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div>}

      <BaseModal isOpen={showResultModal} onClose={resetFlow} title="Importación completada">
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
          {analysis.error > 0 && (
            <Button variant="ghost" onClick={downloadLog} className="text-red-600 underline">
              Descargar {analysis.error} error{analysis.error === 1 ? '' : 'es'}
            </Button>
          )}
          <Button onClick={resetFlow} className="w-full mt-4">Finalizar</Button>
        </div>
      </BaseModal>

      <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-xs border border-slate-100 dark:border-gray-700 mb-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h2 className="text-xl font-black dark:text-white">Previsualización y mapeo</h2>
            <p className="text-xs text-slate-500 mt-1">Revisa las columnas detectadas. Puedes cambiarlas si el archivo usa otros nombres.</p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="import-mode" className="text-xs font-bold text-slate-500">Tipo:</label>
            <select
              id="import-mode"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 dark:text-white text-sm"
              value={mode}
              onChange={event => setMode(event.target.value as ImportMode)}
            >
              <option value="workers">Importar trabajadores</option>
              <option value="attendance">Importar asistencia/ausencias</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
          {mappingSelect('name', mode === 'workers')}
          {mappingSelect('rut', mode === 'workers')}
          {mappingSelect('section', false)}
          {mappingSelect('date', mode === 'attendance')}
          {mappingSelect('status', mode === 'attendance')}
        </div>

        {wideColumns > 0 && (
          <p className="mt-3 text-xs font-bold text-indigo-600 dark:text-indigo-300">
            Formato ancho detectado: {wideColumns} columnas de días. No necesitas asignar fecha ni tipo.
          </p>
        )}

        <div className="flex flex-wrap gap-3 mt-4 items-center">
          <Badge className="bg-emerald-100 text-emerald-700">Válidos: {analysis.valid}</Badge>
          <Badge className="bg-red-100 text-red-700">Con error: {analysis.error}</Badge>
          <span className="text-xs text-slate-400">Filas analizadas: {analysis.rows.length}</span>
          {analysis.error > 0 && (
            <button onClick={downloadLog} className="ml-auto text-xs text-red-600 underline">Descargar log de errores</button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-hidden border border-slate-200 dark:border-gray-700 rounded-2xl bg-white dark:bg-gray-800 shadow-xs flex flex-col">
        <div className="overflow-auto flex-1">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 dark:bg-gray-900 text-xs uppercase font-bold text-slate-500 sticky top-0 z-10">
              <tr>
                <th className="p-3 text-center">#</th>
                <th className="p-3">Nombre</th>
                <th className="p-3">RUT</th>
                {analysis.kind === 'workers'
                  ? <th className="p-3">Sección</th>
                  : <th className="p-3">Fecha</th>}
                {analysis.kind === 'attendance' && <th className="p-3">Tipo detectado</th>}
                <th className="p-3">Coincidencia</th>
                <th className="p-3 text-center">Estado</th>
                <th className="p-3">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
              {analysis.rows.slice(0, 200).map(row => (
                <tr key={row.id} className={row.status === 'error' ? 'bg-red-50/40 dark:bg-red-900/10' : ''}>
                  <td className="p-3 text-center text-slate-400">{row.index}</td>
                  <td className="p-3 font-semibold dark:text-white">{row.rawName || <span className="text-slate-300">—</span>}</td>
                  <td className="p-3 font-mono text-xs">{row.rawRut || <span className="text-slate-300">—</span>}</td>
                  {row.kind === 'worker'
                    ? <td className="p-3 text-xs">{row.rawSection}</td>
                    : <td className="p-3 text-xs">{row.dateKey || row.rawDate || <span className="text-slate-300">—</span>}</td>}
                  {analysis.kind === 'attendance' && (
                    <td className="p-3 text-xs">
                      {row.kind === 'attendance' && row.parsedStatus
                        ? statusLabel(row.parsedStatus)
                        : (row.kind === 'attendance' && row.rawStatus) || <span className="text-slate-300">—</span>}
                    </td>
                  )}
                  <td className="p-3 text-xs text-slate-500">
                    {row.kind === 'attendance'
                      ? (row.workerName || '—')
                      : (row.status === 'valid' ? 'Nuevo' : '—')}
                  </td>
                  <td className="p-3 text-center">{row.status === 'valid' ? '✅' : '⚠️'}</td>
                  <td className="p-3 text-xs text-red-600">{row.errors.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {analysis.rows.length > 200 && (
            <div className="p-3 text-xs text-slate-400 text-center">Mostrando 200 de {analysis.rows.length} filas.</div>
          )}
          {analysis.rows.length === 0 && (
            <div className="p-8 text-center text-slate-400 text-sm">No se detectaron filas con datos. Revisa el mapeo de columnas.</div>
          )}
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-3">
        <Button variant="secondary" onClick={resetFlow} disabled={isSubmitting}>Cancelar</Button>
        <Button onClick={() => void confirmImport()} isLoading={isSubmitting} disabled={analysis.valid === 0} className="bg-indigo-600 text-white hover:bg-indigo-700">
          {analysis.kind === 'workers'
            ? `Importar ${analysis.valid} trabajador${analysis.valid === 1 ? '' : 'es'}`
            : `Aplicar ${analysis.valid} registro${analysis.valid === 1 ? '' : 's'}`}
        </Button>
      </div>
    </div>
  );
};
