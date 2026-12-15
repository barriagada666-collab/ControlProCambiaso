import { isValidRut, normalizeRut } from '@controlpro/platform';
import type { AttendanceGateway, WorkerInfo, WorkersDirectory } from './directory.js';
import type { NewImportRow } from './repository.js';
import type { AttendanceStatusCode } from './domain.js';
import { normalizeImportRow, type ParsedTable } from './parser.js';

export interface AnalyzerDeps {
  workers: WorkersDirectory;
  attendance: AttendanceGateway;
}

export interface AnalyzedTable {
  rows: NewImportRow[];
  summary: {
    total: number;
    valid: number;
    duplicates: number;
    conflicts: number;
    errors: number;
  };
}

const minutesOfDay = (instant: string | null): number | null => {
  if (!instant) return null;
  const match = /T(\d{2}):(\d{2})/.exec(instant);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
};

const lateMinutesFor = (
  status: AttendanceStatusCode,
  checkIn: string | null,
  declared: number | null,
): number | null => {
  if (status !== 'AT') return null;
  if (declared !== null && declared > 0) return declared;
  const minutes = minutesOfDay(checkIn);
  if (minutes === null) return null;
  // Sin turno consultable en esta fase: se asume jornada desde las 08:00.
  return Math.max(1, minutes - 8 * 60);
};

const recommend = (
  imported: Record<string, unknown>,
  existing: Record<string, unknown> | null,
): { decision: string; reason: string } => {
  if (!existing) {
    return { decision: 'ACCEPT_IMPORTED', reason: 'No existe registro previo para trabajador y fecha.' };
  }
  if (existing.source === 'MANUAL') {
    return {
      decision: 'KEEP_EXISTING',
      reason: 'El registro existente fue ingresado manualmente; se prioriza la fuente humana.',
    };
  }
  if (existing.status === imported.status) {
    const completesTimes =
      (Boolean(imported.checkIn) && !existing.checkIn) ||
      (Boolean(imported.checkOut) && !existing.checkOut);
    return completesTimes
      ? { decision: 'MERGE', reason: 'Mismo estado; el importado aporta horas faltantes.' }
      : { decision: 'KEEP_EXISTING', reason: 'Mismo estado y sin datos adicionales que fusionar.' };
  }
  return {
    decision: 'REVIEW',
    reason: `El estado existente (${String(existing.status)}) difiere del importado (${String(imported.status)}).`,
  };
};

export const analyzeTable = async (
  table: ParsedTable,
  deps: AnalyzerDeps,
): Promise<AnalyzedTable> => {
  const workerCache = new Map<string, WorkerInfo | null>();
  const existingCache = new Map<string, Record<string, unknown> | null>();
  const seen = new Map<string, Record<string, unknown>>();
  const rows: NewImportRow[] = [];

  for (const parsed of table.rows) {
    const normalized = normalizeImportRow(parsed.raw);
    const base = {
      rawData: parsed.raw,
      normalized: { ...normalized },
      workerId: null as string | null,
      workerRut: normalized.rut,
      workerName: normalized.workerName,
      workDate: normalized.workDate,
      statusRaw: normalized.statusRaw || null,
      statusCode: normalized.statusCode,
      checkIn: normalized.checkIn,
      checkOut: normalized.checkOut,
      kind: 'ERROR',
      existingData: null as Record<string, unknown> | null,
      importedData: null as Record<string, unknown> | null,
      aiRecommendation: null as string | null,
      aiReason: null as string | null,
    };

    if (!normalized.rut) {
      rows.push({ ...base, aiRecommendation: 'REVIEW', aiReason: 'Falta la columna o el valor de RUT.' });
      continue;
    }
    const rut = normalizeRut(normalized.rut);
    if (!isValidRut(rut)) {
      rows.push({ ...base, workerRut: rut, aiRecommendation: 'REVIEW', aiReason: 'RUT inválido (dígito verificador).' });
      continue;
    }
    if (!workerCache.has(rut)) workerCache.set(rut, await deps.workers.findByRut(rut));
    const worker = workerCache.get(rut) ?? null;
    if (!worker) {
      rows.push({
        ...base,
        workerRut: rut,
        aiRecommendation: 'REVIEW',
        aiReason: 'El RUT no corresponde a un trabajador registrado.',
      });
      continue;
    }
    base.workerId = worker.id;
    base.workerName = worker.fullName;
    if (!worker.active) {
      rows.push({
        ...base,
        kind: 'ERROR',
        aiRecommendation: 'REVIEW',
        aiReason: 'El trabajador está inactivo.',
      });
      continue;
    }
    if (!normalized.workDate) {
      rows.push({
        ...base,
        kind: 'ERROR',
        aiRecommendation: 'REVIEW',
        aiReason: 'Fecha ausente o inválida.',
      });
      continue;
    }
    if (!normalized.statusCode) {
      rows.push({
        ...base,
        kind: 'ERROR',
        aiRecommendation: 'REVIEW',
        aiReason: `Estado desconocido: "${normalized.statusRaw}".`,
      });
      continue;
    }

    const lateMinutes = lateMinutesFor(normalized.statusCode, normalized.checkIn, normalized.lateMinutes);
    if (normalized.statusCode === 'AT' && lateMinutes === null) {
      rows.push({
        ...base,
        kind: 'ERROR',
        aiRecommendation: 'REVIEW',
        aiReason: 'El estado AT requiere minutos de atraso o una hora de entrada.',
      });
      continue;
    }
    if (normalized.statusCode === 'AC' && (!normalized.noticeReceiver || !normalized.checkIn)) {
      rows.push({
        ...base,
        kind: 'ERROR',
        aiRecommendation: 'REVIEW',
        aiReason: 'El estado AC requiere hora del aviso (entrada) y receptor; indíquelos al resolver.',
      });
      continue;
    }

    const importedData: Record<string, unknown> = {
      workerId: worker.id,
      departmentId: worker.departmentId,
      workDate: normalized.workDate,
      status: normalized.statusCode,
      checkIn: normalized.checkIn,
      checkOut: normalized.checkOut,
      lateMinutes: lateMinutes ?? 0,
      justification: normalized.notes,
      notes: normalized.notes,
      ...(normalized.noticeReceiver ? { noticeReceiver: normalized.noticeReceiver } : {}),
      ...(normalized.statusCode === 'AC' && normalized.checkIn ? { notifiedAt: normalized.checkIn } : {}),
    };

    const key = `${worker.id}:${normalized.workDate}`;
    const previous = seen.get(key);
    if (previous) {
      rows.push({
        ...base,
        kind: 'DUPLICATE',
        importedData,
        existingData: previous,
        aiRecommendation: 'KEEP_EXISTING',
        aiReason: 'La misma fila (trabajador y fecha) aparece más de una vez en el archivo.',
      });
      continue;
    }
    seen.set(key, importedData);

    if (!existingCache.has(key)) {
      const existing = await deps.attendance.find(worker.id, normalized.workDate);
      existingCache.set(
        key,
        existing
          ? {
              id: existing.id,
              workerId: existing.workerId,
              workDate: existing.workDate,
              status: existing.status,
              checkIn: existing.checkIn,
              checkOut: existing.checkOut,
              source: existing.source,
              notes: existing.notes,
            }
          : null,
      );
    }
    const existing = existingCache.get(key) ?? null;
    const recommendation = recommend(importedData, existing);
    rows.push({
      ...base,
      kind: existing ? 'CONFLICT' : 'NEW',
      statusCode: normalized.statusCode,
      importedData,
      existingData: existing,
      aiRecommendation: recommendation.decision,
      aiReason: recommendation.reason,
    });
  }

  return {
    rows,
    summary: {
      total: rows.length,
      valid: rows.filter((row) => row.kind === 'NEW').length,
      duplicates: rows.filter((row) => row.kind === 'DUPLICATE').length,
      conflicts: rows.filter((row) => row.kind === 'CONFLICT').length,
      errors: rows.filter((row) => row.kind === 'ERROR').length,
    },
  };
};
