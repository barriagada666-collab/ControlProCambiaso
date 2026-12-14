import React, { useCallback, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { useApp } from '../../context/AppContext';
import { Button, Card, Icon, Badge, BaseModal, Toast } from '../../components/common/UiComponents';
import { cleanRut, formatRut, getRutError } from '../../utils/rutUtils';
import { AttendanceStatus, Worker } from '../../types/domain';

type Mode = 'workers' | 'attendance';
type Field = 'name' | 'rut' | 'section' | 'date' | 'status';

interface Mapping {
    name: number;
    rut: number;
    section: number;
    date: number;
    status: number;
}

interface WorkerRow {
    index: number;
    rawName: string;
    rawRut: string;
    rawSection: string;
    status: 'valid' | 'error';
    errors: string[];
    parsedWorker?: Omit<Worker, 'id'>;
}

interface AttendanceRow {
    index: number;
    rawName: string;
    rawRut: string;
    rawDate: string;
    rawStatus: string;
    dateKey?: string;
    parsedStatus?: AttendanceStatus;
    workerId?: string;
    workerName?: string;
    status: 'valid' | 'error';
    errors: string[];
}

const NONE = -1;

const normalize = (v: unknown) =>
    String(v ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();

const includesAny = (h: string, words: string[]) => words.some(w => h.includes(w));

/** Parser CSV propio: detecta delimitador y respeta comillas. No convierte tipos. */
const parseCsv = (text: string): string[][] => {
    const sample = text.split(/\r?\n/).slice(0, 5).join('\n');
    const candidates = [',', ';', '\t', '|'];
    const counts = candidates.map(d => ({ d, n: sample.split(d).length - 1 }));
    counts.sort((a, b) => b.n - a.n);
    const delim = counts[0].n > 0 ? counts[0].d : ',';
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; }
                else inQuotes = false;
            } else field += ch;
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === delim) {
            row.push(field); field = '';
        } else if (ch === '\n') {
            row.push(field); rows.push(row); row = []; field = '';
        } else if (ch !== '\r') {
            field += ch;
        }
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    // limpia BOM y espacios externos
    return rows.map(r => r.map(c => c.replace(/^\uFEFF/, '').trim()));
};

const guessColumn = (headers: string[], words: string[]): number => {
    const norm = headers.map(normalize);
    // exact-ish first
    let idx = norm.findIndex(h => words.some(w => h === w));
    if (idx !== -1) return idx;
    return norm.findIndex(h => includesAny(h, words));
};

const guessMapping = (headers: string[]): Mapping => ({
    name: guessColumn(headers, ['trabajador', 'nombre', 'empleado', 'funcionario', 'persona', 'colaborador']),
    rut: guessColumn(headers, ['rut', 'run', 'dni', 'cedula', 'identificacion', 'documento']),
    section: guessColumn(headers, ['seccion', 'sección', 'area', 'departamento', 'unidad', 'gerencia']),
    date: guessColumn(headers, ['fecha', 'dia', 'day', 'date', 'jornada']),
    status: guessColumn(headers, ['tipo', 'estado', 'ausencia', 'motivo', 'asistencia', 'novedad', 'evento']),
});

const MONTHS_ES: Record<string, number> = {
    ene: 0, enero: 0, feb: 1, febrero: 1, mar: 2, marzo: 2, abr: 3, abril: 3,
    may: 4, mayo: 4, jun: 5, junio: 5, jul: 6, julio: 6, ago: 7, agosto: 7,
    sep: 8, septiembre: 8, set: 8, oct: 9, octubre: 9, nov: 10, noviembre: 10,
    dic: 11, diciembre: 11,
};

const toKey = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

/** Valida y normaliza una fecha evitando desbordes (31/02, meses fuera de rango, etc). */
const validKey = (y: number, m: number, d: number): string | null => {
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return toKey(dt);
};

const parseExcelDate = (value: unknown): string | null => {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date && !isNaN(value.getTime())) return validKey(value.getFullYear(), value.getMonth() + 1, value.getDate());
    if (typeof value === 'number' && isFinite(value)) {
        if (value < 1 || value > 80000) return null; // serial de Excel razonable
        // Algunos exportadores dejan la hora pegada al día siguiente (23:59). Redondeamos
        // solo cuando la fracción está cerca de medianoche; si no, tomamos el día.
        const frac = value - Math.floor(value);
        const serial = (frac >= 0.9 || frac <= 0.1) ? Math.round(value) : Math.floor(value);
        const d = XLSX.SSF.parse_date_code(serial);
        if (d && d.y && d.m && d.d) return validKey(d.y, d.m, d.d);
    }
    const s = String(value).trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) return validKey(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (m) {
        const y = m[3].length === 2 ? (+m[3] > 50 ? 1900 + +m[3] : 2000 + +m[3]) : +m[3];
        return validKey(y, +m[2], +m[1]);
    }
    // "10 de diciembre de 2026", "10 dic 2026", "diciembre 10 2026"
    const norm = normalize(s);
    const monthMatch = norm.match(/(\d{1,2})\s*(?:de\s*)?([a-z]+)(?:\s*(?:de\s*)?(\d{2,4}))?/);
    if (monthMatch && MONTHS_ES[monthMatch[2].slice(0, 3)] !== undefined) {
        const month = MONTHS_ES[monthMatch[2].slice(0, 3)];
        const day = +monthMatch[1];
        const year = monthMatch[3] ? (monthMatch[3].length === 2 ? 2000 + +monthMatch[3] : +monthMatch[3]) : new Date().getFullYear();
        return validKey(year, month + 1, day);
    }
    // dd/mm sin año → año actual
    m = s.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
    if (m) return validKey(new Date().getFullYear(), +m[2], +m[1]);
    // último recurso: parseo nativo (ISO con hora, etc.)
    if (s.length >= 8) {
        const d = new Date(s);
        if (!isNaN(d.getTime())) return validKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
    return null;
};

const HEADER_HINTS: Record<string, string[]> = {
    name: ['trabajador', 'nombre', 'empleado', 'funcionario', 'persona', 'colaborador', 'apellido'],
    rut: ['rut', 'run', 'dni', 'cedula', 'identificacion', 'documento'],
    section: ['seccion', 'area', 'departamento', 'unidad', 'gerencia', 'planta', 'faena', 'ubicacion'],
    date: ['fecha', 'dia', 'day', 'date', 'jornada', 'periodo'],
    status: ['tipo', 'estado', 'ausencia', 'motivo', 'asistencia', 'novedad', 'evento', 'justificacion'],
};

/** Busca la fila de encabezados real (los archivos suelen traer títulos arriba). */
const findHeaderRow = (rows: any[][]): number => {
    const limit = Math.min(rows.length, 15);
    let best = 0;
    let bestScore = 0;
    for (let i = 0; i < limit; i++) {
        const cells = (rows[i] || []).map(normalize).filter(Boolean);
        if (!cells.length) continue;
        const groups = new Set<string>();
        cells.forEach(h => Object.entries(HEADER_HINTS).forEach(([group, words]) => {
            if (words.some(w => h.includes(w))) groups.add(group);
        }));
        if (groups.size > bestScore) { best = i; bestScore = groups.size; }
    }
    return bestScore >= 2 ? best : 0;
};

const parseStatus = (value: unknown): AttendanceStatus | null => {
    const s = normalize(value);
    if (!s) return null;
    if (includesAny(s, ['presente', 'asistio', 'present', 'ok', 'trabajado', 'normal'])) return AttendanceStatus.PRESENT;
    if (includesAny(s, ['ausente', 'absent', 'inasistencia', 'falta', 'no asistio', 'no se present', 'suspend', 'suspension', 'retiro'])) return AttendanceStatus.ABSENT;
    if (includesAny(s, ['atraso', 'tarde', 'late', 'retraso', 'tardanza'])) return AttendanceStatus.LATE;
    if (includesAny(s, ['licencia', 'medica', 'license', 'reposo', 'enfermo', 'enfermedad'])) return AttendanceStatus.LICENSE;
    if (includesAny(s, ['vacacion', 'vacation', 'feriado legal'])) return AttendanceStatus.VACATION;
    if (includesAny(s, ['permiso', 'permit', 'administrativo', 'personal', 'sin goce'])) return AttendanceStatus.PERMIT;
    // códigos de una letra usados en planillas
    if (s === 'p' || s === 'x') return AttendanceStatus.PRESENT;
    if (s === 'a' || s === 'f') return AttendanceStatus.ABSENT;
    if (s === 't') return AttendanceStatus.LATE;
    if (s === 'l') return AttendanceStatus.LICENSE;
    if (s === 'v') return AttendanceStatus.VACATION;
    if (s === 'pe') return AttendanceStatus.PERMIT;
    return null;
};

const statusLabel = (s: AttendanceStatus) => ({
    [AttendanceStatus.PRESENT]: 'Presente',
    [AttendanceStatus.ABSENT]: 'Ausente',
    [AttendanceStatus.LATE]: 'Atraso',
    [AttendanceStatus.LICENSE]: 'Licencia',
    [AttendanceStatus.VACATION]: 'Vacaciones',
    [AttendanceStatus.PERMIT]: 'Permiso',
}[s]);

const cell = (row: any[], idx: number) => (idx >= 0 && idx < row.length ? row[idx] : '');

export const ImportsView = () => {
    const { importWorkers, workers, markAttendance } = useApp();
    const [dragActive, setDragActive] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [importStep, setImportStep] = useState<'upload' | 'preview' | 'result'>('upload');
    const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
    const [showResultModal, setShowResultModal] = useState(false);

    // auto-dismiss toast
    React.useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 3500);
        return () => clearTimeout(t);
    }, [toast]);

    const [headers, setHeaders] = useState<string[]>([]);
    const [rows, setRows] = useState<any[][]>([]);
    const [mapping, setMapping] = useState<Mapping>({ name: NONE, rut: NONE, section: NONE, date: NONE, status: NONE });
    const [mode, setMode] = useState<Mode>('workers');

    const handleDrag = useCallback((e: React.DragEvent) => {
        e.preventDefault(); e.stopPropagation();
        if (e.type === 'dragenter' || e.type === 'dragover') setDragActive(true);
        else if (e.type === 'dragleave') setDragActive(false);
    }, []);

    const processFile = async (file: File) => {
        const name = file.name.toLowerCase();
        if (!name.match(/\.(xlsx|xls|csv)$/)) {
            setToast({ msg: 'Formatos soportados: .xlsx, .xls, .csv', type: 'error' });
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            setToast({ msg: 'Archivo excede 5MB', type: 'error' });
            return;
        }
        setIsProcessing(true);
        const isCsv = name.endsWith('.csv');
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = e.target?.result;
                let json: any[][];
                if (isCsv) {
                    // CSV se parsea directo para no reinterpretar fechas dd/mm/aaaa como mm/dd/yyyy
                    json = parseCsv(String(data ?? ''));
                } else {
                    const workbook = XLSX.read(data, { type: 'binary' });
                    const sheet = workbook.Sheets[workbook.SheetNames[0]];
                    json = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true }) as any[][];
                }
                const clean = json.filter(r => Array.isArray(r) && r.some(v => String(v ?? '').trim() !== ''));
                if (clean.length < 2) throw new Error('Archivo vacío o sin datos.');

                // Detecta la fila real de encabezados aunque haya títulos arriba
                const headerRow = findHeaderRow(clean);
                const width = clean.reduce((w, r) => Math.max(w, r.length), 0);
                const hdrs = Array.from({ length: width }, (_, i) => {
                    const h = String(clean[headerRow]?.[i] ?? '').trim();
                    return h || `Columna ${i + 1}`;
                });
                const body = clean.slice(headerRow + 1);
                if (!body.length) throw new Error('El archivo solo contiene encabezados.');

                const map = guessMapping(hdrs);
                const looksWide = hdrs.filter(h => parseExcelDate(h)).length >= 2;
                setHeaders(hdrs);
                setRows(body);
                setMapping(map);
                // automático: columnas de fecha/estado o formato ancho → asistencia
                setMode(map.date !== NONE || map.status !== NONE || looksWide ? 'attendance' : 'workers');
                setImportStep('preview');
            } catch (err: any) {
                setToast({ msg: err.message || 'No se pudo leer el archivo.', type: 'error' });
            } finally {
                setIsProcessing(false);
            }
        };
        if (isCsv) reader.readAsText(file, 'UTF-8');
        else reader.readAsBinaryString(file);
    };

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault(); e.stopPropagation();
        setDragActive(false);
        if (e.dataTransfer.files?.[0]) processFile(e.dataTransfer.files[0]);
    }, []); // eslint-disable-line

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files?.[0]) processFile(e.target.files[0]);
        e.target.value = '';
    };

    const setField = (field: Field, value: number) => setMapping(m => ({ ...m, [field]: value }));

    const workerByRut = useMemo(() => {
        const m = new Map<string, Worker>();
        workers.forEach(w => m.set(cleanRut(w.rut), w));
        return m;
    }, [workers]);

    const workerByName = useMemo(() => {
        const m = new Map<string, Worker>();
        workers.forEach(w => m.set(normalize(w.name), w));
        return m;
    }, [workers]);

    const analysis = useMemo(() => {
        // Coincidencia de trabajador: RUT exacto → nombre exacto → similitud por tokens
        const findWorker = (rawRut: string, rawName: string): Worker | undefined => {
            const clean = cleanRut(rawRut);
            if (clean) {
                const byRut = workerByRut.get(clean);
                if (byRut) return byRut;
            }
            const n = normalize(rawName);
            if (!n) return undefined;
            const exact = workerByName.get(n);
            if (exact) return exact;
            const tokens = n.split(/\s+/).filter(t => t.length > 2);
            if (!tokens.length) return undefined;
            let best: Worker | undefined;
            let bestScore = 0;
            workers.forEach(w => {
                const wn = normalize(w.name);
                const score = tokens.filter(t => wn.includes(t)).length;
                if (score > bestScore) { bestScore = score; best = w; }
            });
            return best && (bestScore >= 2 || (tokens.length === 1 && bestScore === 1)) ? best : undefined;
        };

        if (mode === 'workers') {
            const existingRuts = new Set(workers.map(w => cleanRut(w.rut)));
            const seen = new Set<string>();
            const out: WorkerRow[] = [];
            rows.forEach((row, i) => {
                const rawName = mapping.name !== NONE ? String(cell(row, mapping.name) ?? '').trim() : '';
                const rawRut = mapping.rut !== NONE ? String(cell(row, mapping.rut) ?? '').trim() : '';
                const rawSection = mapping.section !== NONE ? String(cell(row, mapping.section) ?? '').trim() : '';
                if (!rawName && !rawRut) return; // fila vacía
                const errors: string[] = [];
                const clean = cleanRut(rawRut);
                if (!rawName) errors.push('Nombre vacío');
                else if (rawName.length < 3) errors.push('Nombre muy corto');
                if (mapping.rut === NONE) errors.push('Columna RUT no asignada');
                else if (!rawRut) errors.push('RUT vacío');
                else if (getRutError(rawRut)) errors.push('RUT inválido');
                else if (existingRuts.has(clean)) errors.push('RUT ya existe en BD');
                else if (seen.has(clean)) errors.push('RUT duplicado en archivo');
                if (clean && !errors.includes('RUT duplicado en archivo')) seen.add(clean);
                out.push({
                    index: i + 2,
                    rawName, rawRut, rawSection: rawSection || 'Sin Sección',
                    status: errors.length === 0 ? 'valid' : 'error',
                    errors,
                    parsedWorker: errors.length === 0 ? {
                        name: rawName,
                        rut: formatRut(rawRut),
                        section: rawSection || 'Sin Sección',
                        active: true,
                        jobTitle: 'Importado',
                        hireDate: new Date().toISOString().split('T')[0],
                        shift: 'Mañana',
                    } : undefined,
                });
            });
            return { kind: 'workers' as const, rows: out, valid: out.filter(r => r.status === 'valid').length, error: out.filter(r => r.status === 'error').length };
        }

        // --- ASISTENCIA / AUSENCIAS ---
        const out: AttendanceRow[] = [];

        // Formato ancho: una columna por día (encabezados tipo fecha)
        const wideDateCols = mapping.date === NONE && mapping.status === NONE
            ? headers.map((h, i) => ({ i, dateKey: parseExcelDate(h) })).filter(c => !!c.dateKey)
            : [];
        const isWide = wideDateCols.length >= 2;

        rows.forEach((row, i) => {
            const rawName = mapping.name !== NONE ? String(cell(row, mapping.name) ?? '').trim() : '';
            const rawRut = mapping.rut !== NONE ? String(cell(row, mapping.rut) ?? '').trim() : '';

            if (isWide) {
                const matched = findWorker(rawRut, rawName);
                if (!matched) {
                    if (rawName || rawRut) {
                        out.push({ index: i + 2, rawName, rawRut, rawDate: '', rawStatus: '', status: 'error', errors: ['Trabajador no encontrado (RUT/nombre)'] });
                    }
                    return;
                }
                wideDateCols.forEach(c => {
                    const rawVal = cell(row, c.i);
                    const rawStatus = String(rawVal ?? '').trim();
                    if (!rawStatus || rawStatus === '-' || rawStatus === '—') return;
                    const parsed = parseStatus(rawVal);
                    if (!parsed) {
                        if (/^\d+([.,]\d+)?$/.test(rawStatus)) return; // totales u horas, no son estados
                        out.push({ index: i + 2, rawName: matched.name, rawRut: matched.rut, rawDate: c.dateKey!, rawStatus, dateKey: c.dateKey!, workerId: matched.id, workerName: matched.name, status: 'error', errors: [`Tipo no reconocido: "${rawStatus}"`] });
                        return;
                    }
                    out.push({ index: i + 2, rawName: matched.name, rawRut: matched.rut, rawDate: c.dateKey!, rawStatus, dateKey: c.dateKey!, parsedStatus: parsed, workerId: matched.id, workerName: matched.name, status: 'valid', errors: [] });
                });
                return;
            }

            // Formato largo: una fila por marca
            const rawDateVal = mapping.date !== NONE ? cell(row, mapping.date) : '';
            const rawStatusVal = mapping.status !== NONE ? cell(row, mapping.status) : '';
            const rawDate = rawDateVal instanceof Date ? toKey(rawDateVal) : String(rawDateVal ?? '').trim();
            const rawStatus = String(rawStatusVal ?? '').trim();
            if (!rawName && !rawRut && !rawDate && !rawStatus) return;

            const errors: string[] = [];
            const dateKey = parseExcelDate(rawDateVal);
            const parsedStatus = parseStatus(rawStatusVal);
            const matched = findWorker(rawRut, rawName);

            if (!matched) errors.push('Trabajador no encontrado (RUT/nombre)');
            if (mapping.date === NONE) errors.push('Columna fecha no asignada');
            else if (!dateKey) errors.push('Fecha inválida');
            if (mapping.status === NONE) errors.push('Columna tipo/estado no asignada');
            else if (!parsedStatus) errors.push('Tipo de ausencia no reconocido');

            out.push({
                index: i + 2, rawName: rawName || matched?.name || '', rawRut, rawDate, rawStatus,
                dateKey: dateKey || undefined,
                parsedStatus: parsedStatus || undefined,
                workerId: matched?.id,
                workerName: matched?.name,
                status: errors.length === 0 ? 'valid' : 'error',
                errors,
            });
        });

        // Duplicados (misma persona y fecha): se conserva el primero
        const seenKeys = new Set<string>();
        out.forEach(r => {
            if (r.status !== 'valid' || !r.workerId || !r.dateKey) return;
            const key = `${r.workerId}|${r.dateKey}`;
            if (seenKeys.has(key)) {
                r.status = 'error';
                r.errors.push('Duplicado en archivo (misma persona y fecha)');
            } else seenKeys.add(key);
        });

        return { kind: 'attendance' as const, rows: out, valid: out.filter(r => r.status === 'valid').length, error: out.filter(r => r.status === 'error').length };
    }, [mode, rows, mapping, workers, workerByRut, workerByName, headers]);

    const confirmImport = () => {
        if (analysis.kind === 'workers') {
            const validWorkers = analysis.rows.filter(r => r.status === 'valid' && r.parsedWorker).map(r => r.parsedWorker!);
            if (validWorkers.length === 0) return;
            importWorkers(validWorkers);
        } else {
            const valid = analysis.rows.filter(r => r.status === 'valid' && r.workerId && r.dateKey && r.parsedStatus);
            if (valid.length === 0) return;
            valid.forEach(r => markAttendance(r.workerId!, r.dateKey!, r.parsedStatus!, `Importado: ${r.rawStatus || statusLabel(r.parsedStatus!)}`));
        }
        setShowResultModal(true);
    };

    const downloadLog = () => {
        const errs = analysis.rows.filter(r => r.status === 'error');
        const header = analysis.kind === 'workers'
            ? 'Fila,Nombre,RUT,Errores'
            : 'Fila,Nombre,RUT,Fecha,Tipo,Errores';
        const body = errs.map((r: any) => analysis.kind === 'workers'
            ? `${r.index},"${r.rawName}","${r.rawRut}","${r.errors.join('; ')}"`
            : `${r.index},"${r.rawName}","${r.rawRut}","${r.rawDate}","${r.rawStatus}","${r.errors.join('; ')}"`).join('\n');
        const blob = new Blob([header + '\n' + body], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'errores_import.csv'; a.click();
        URL.revokeObjectURL(url);
    };

    const colOptions = (allowNone = true) => (
        <>
            {allowNone && <option value={NONE}>— No asignada —</option>}
            {headers.map((h, i) => <option key={i} value={i}>{h || `Columna ${i + 1}`}</option>)}
        </>
    );

    const mappingSelect = (label: string, field: Field, required: boolean, allowNone = true) => (
        <label className="flex flex-col gap-1 text-xs font-bold text-slate-600 dark:text-slate-300">
            <span>{label} {required && <span className="text-red-500">*</span>}</span>
            <select
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm font-normal"
                value={mapping[field]}
                onChange={e => setField(field, Number(e.target.value))}
            >
                {colOptions(allowNone)}
            </select>
        </label>
    );

    if (importStep === 'upload') {
        return (
            <div className="p-6 max-w-4xl mx-auto animate-fadeIn">
                {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.msg} type={toast.type} /></div>}
                <Card className={`p-10 text-center border-2 border-dashed transition-all ${dragActive ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20' : 'border-slate-300 dark:border-gray-700'}`}>
                    <div onDragEnter={handleDrag} onDragLeave={handleDrag} onDragOver={handleDrag} onDrop={handleDrop} className="py-12">
                        <Icon name="upload" className="w-16 h-16 mx-auto text-indigo-500 mb-4" />
                        <h3 className="text-2xl font-bold dark:text-white">Importación inteligente (Excel/CSV)</h3>
                        <p className="text-slate-500 my-3 max-w-xl mx-auto">
                            Sube un archivo y el sistema <span className="font-semibold text-slate-700 dark:text-slate-200">detecta automáticamente</span> las columnas
                            (nombre, RUT, fecha, tipo de ausencia). Podrás ajustar el mapeo antes de importar.
                        </p>
                        <p className="text-xs text-slate-400 mb-6">Soporta: trabajadores nuevos o marcas de asistencia/ausencia.</p>
                        <label className="cursor-pointer inline-block">
                            <input type="file" className="hidden" accept=".xlsx,.xls,.csv" onChange={handleFileChange} />
                            <span className="px-6 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-500/30">
                                {isProcessing ? 'Analizando...' : 'Seleccionar archivo'}
                            </span>
                        </label>
                    </div>
                </Card>
            </div>
        );
    }

    return (
        <div className="p-6 max-w-6xl mx-auto animate-fadeIn h-[calc(100vh-100px)] flex flex-col">
            {toast && <div className="fixed top-24 right-6 z-50"><Toast message={toast.msg} type={toast.type} /></div>}
            <BaseModal isOpen={showResultModal} onClose={() => { setShowResultModal(false); setImportStep('upload'); setRows([]); }} title="Importación completada">
                <div className="text-center p-6">
                    <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-4"><Icon name="check" className="w-8 h-8"/></div>
                    <h3 className="text-xl font-bold">¡Listo!</h3>
                    <p className="text-slate-600 mb-4">
                        {analysis.kind === 'workers'
                            ? `Se importaron ${analysis.valid} trabajadores.`
                            : `Se aplicaron ${analysis.valid} registros de asistencia/ausencia.`}
                    </p>
                    {analysis.error > 0 && <Button variant="ghost" onClick={downloadLog} className="text-red-600 underline">Descargar {analysis.error} errores</Button>}
                    <Button onClick={() => { setShowResultModal(false); setImportStep('upload'); setRows([]); }} className="w-full mt-4">Finalizar</Button>
                </div>
            </BaseModal>

            <div className="bg-white dark:bg-gray-800 p-4 rounded-2xl shadow-xs border border-slate-100 dark:border-gray-700 mb-4">
                <div className="flex flex-wrap justify-between items-center gap-3">
                    <div>
                        <h2 className="text-xl font-black dark:text-white">Previsualización y mapeo</h2>
                        <p className="text-xs text-slate-500 mt-1">Revisa las columnas detectadas. Puedes cambiarlas si el archivo usa otros nombres.</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-500">Tipo:</span>
                        <select className="px-3 py-2 rounded-lg border border-slate-200 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm" value={mode} onChange={e => setMode(e.target.value as Mode)}>
                            <option value="workers">Importar trabajadores</option>
                            <option value="attendance">Importar asistencia/ausencias</option>
                        </select>
                    </div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mt-4">
                    {mappingSelect('Nombre', 'name', mode === 'workers')}
                    {mappingSelect('RUT', 'rut', mode === 'workers')}
                    {mappingSelect('Sección', 'section', false)}
                    {mappingSelect('Fecha / día', 'date', mode === 'attendance')}
                    {mappingSelect('Tipo / estado', 'status', mode === 'attendance')}
                </div>
                <div className="flex gap-3 mt-4 items-center">
                    <Badge className="bg-emerald-100 text-emerald-700">Válidos: {analysis.valid}</Badge>
                    <Badge className="bg-red-100 text-red-700">Con error: {analysis.error}</Badge>
                    <span className="text-xs text-slate-400">Filas detectadas: {analysis.rows.length}</span>
                    {analysis.error > 0 && <button onClick={downloadLog} className="ml-auto text-xs text-red-600 underline">Descargar log de errores</button>}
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
                                {analysis.kind === 'workers' ? <th className="p-3">Sección</th> : <th className="p-3">Fecha</th>}
                                {analysis.kind === 'attendance' && <th className="p-3">Tipo detectado</th>}
                                <th className="p-3">Coincidencia</th>
                                <th className="p-3 text-center">Estado</th>
                                <th className="p-3">Detalle</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                            {analysis.rows.slice(0, 200).map((r: any) => (
                                <tr key={r.index} className={r.status === 'error' ? 'bg-red-50/40 dark:bg-red-900/10' : ''}>
                                    <td className="p-3 text-center text-slate-400">{r.index}</td>
                                    <td className="p-3 font-semibold dark:text-white">{r.rawName || <span className="text-slate-300">—</span>}</td>
                                    <td className="p-3 font-mono text-xs">{r.rawRut || <span className="text-slate-300">—</span>}</td>
                                    {analysis.kind === 'workers'
                                        ? <td className="p-3 text-xs">{r.rawSection}</td>
                                        : <td className="p-3 text-xs">{r.dateKey || r.rawDate || <span className="text-slate-300">—</span>}</td>}
                                    {analysis.kind === 'attendance' && (
                                        <td className="p-3 text-xs">{r.parsedStatus ? statusLabel(r.parsedStatus) : (r.rawStatus || <span className="text-slate-300">—</span>)}</td>
                                    )}
                                    <td className="p-3 text-xs text-slate-500">{analysis.kind === 'attendance' ? (r.workerName || '—') : (r.status === 'valid' ? 'Nuevo' : '—')}</td>
                                    <td className="p-3 text-center">{r.status === 'valid' ? '✅' : '⚠️'}</td>
                                    <td className="p-3 text-xs text-red-600">{r.errors.join(', ')}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {analysis.rows.length > 200 && <div className="p-3 text-xs text-slate-400 text-center">Mostrando 200 de {analysis.rows.length} filas.</div>}
                    {analysis.rows.length === 0 && <div className="p-8 text-center text-slate-400 text-sm">No se detectaron filas con datos. Revisa el mapeo de columnas.</div>}
                </div>
            </div>

            <div className="mt-4 flex justify-end gap-3">
                <Button variant="secondary" onClick={() => { setImportStep('upload'); setRows([]); }}>Cancelar</Button>
                <Button onClick={confirmImport} disabled={analysis.valid === 0} className="bg-indigo-600 text-white hover:bg-indigo-700">
                    {analysis.kind === 'workers'
                        ? `Importar ${analysis.valid} trabajador${analysis.valid === 1 ? '' : 'es'}`
                        : `Aplicar ${analysis.valid} registro${analysis.valid === 1 ? '' : 's'}`}
                </Button>
            </div>
        </div>
    );
};
