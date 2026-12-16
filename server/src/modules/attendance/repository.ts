import { and, asc, count, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import {
  attendanceHistory, attendanceRecords, attendanceTypes, workers,
  type AttendanceHistoryRow, type AttendanceRow,
} from '../../db/schema';
import { ATTENDANCE_STATUSES, type AttendanceStatus } from '../../domain/attendance';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'delete'>;

export interface AttendanceFilters {
  from?: string;
  to?: string;
  workerId?: string;
}

export interface HistoryFilters {
  workerId?: string;
  dateKey?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface UpsertAttendanceInput {
  workerId: string;
  dateKey: string;
  status?: AttendanceStatus;
  typeCode?: string;
  section?: string;
  reason?: string;
  comment?: string;
  documentRef?: string;
  updatedBy?: string;
  source?: string;
}

export interface AttendanceSummary {
  date: string;
  totalWorkers: number;
  marked: number;
  unmarked: number;
  byStatus: Record<AttendanceStatus, number>;
  attendanceRate: number;
}

const normalizeOptional = (val?: string | null): string | null => {
  const trimmed = val?.trim();
  return trimmed ? trimmed : null;
};

export const findExistingRecordsByKeys = async (
  db: DbExecutor,
  keys: { workerId: string; dateKey: string }[]
): Promise<Map<string, AttendanceRow>> => {
  const map = new Map<string, AttendanceRow>();
  if (keys.length === 0) return map;
  for (let i = 0; i < keys.length; i += 250) {
    const chunk = keys.slice(i, i + 250);
    const conditions = chunk.map(item =>
      and(eq(attendanceRecords.workerId, item.workerId), eq(attendanceRecords.dateKey, item.dateKey))
    );
    const where = conditions.length === 1 ? conditions[0] : or(...conditions);
    const rows = await db.select().from(attendanceRecords).where(where);
    for (const r of rows) {
      map.set(`${r.workerId}|${String(r.dateKey).slice(0, 10)}`, r);
    }
  }
  return map;
};

const resolveCatalogEntries = async (db: DbExecutor) => {
  const list = await db.select().from(attendanceTypes);
  const byCode = new Map(list.map(item => [item.code, item]));
  return byCode;
};

const fetchWorkersMeta = async (db: DbExecutor, workerIds: string[]) => {
  const map = new Map<string, { id: string; rut: string; name: string; section: string }>();
  if (workerIds.length === 0) return map;
  for (let i = 0; i < workerIds.length; i += 500) {
    const chunk = workerIds.slice(i, i + 500);
    const rows = await db
      .select({ id: workers.id, rut: workers.rut, name: workers.name, section: workers.section })
      .from(workers)
      .where(inArray(workers.id, chunk));
    for (const r of rows) map.set(r.id, r);
  }
  return map;
};

const deriveDefaultTypeCode = (status: AttendanceStatus, comment: string | null): string =>
  status === 'ABSENT' && comment ? 'ABSENT_JUSTIFIED' : status;

export const listAttendance = async (db: DbExecutor, filters: AttendanceFilters): Promise<AttendanceRow[]> => {
  const conditions: SQL[] = [];
  if (filters.from) conditions.push(gte(attendanceRecords.dateKey, filters.from));
  if (filters.to) conditions.push(lte(attendanceRecords.dateKey, filters.to));
  if (filters.workerId) conditions.push(eq(attendanceRecords.workerId, filters.workerId));

  return db
    .select()
    .from(attendanceRecords)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(attendanceRecords.dateKey), asc(attendanceRecords.workerId));
};

export const listAttendanceHistory = async (db: DbExecutor, filters: HistoryFilters): Promise<AttendanceHistoryRow[]> => {
  const conditions: SQL[] = [];
  if (filters.workerId) conditions.push(eq(attendanceHistory.workerId, filters.workerId));
  if (filters.dateKey) conditions.push(eq(attendanceHistory.dateKey, filters.dateKey));
  if (filters.from) conditions.push(gte(attendanceHistory.dateKey, filters.from));
  if (filters.to) conditions.push(lte(attendanceHistory.dateKey, filters.to));

  return db
    .select()
    .from(attendanceHistory)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(attendanceHistory.changedAt))
    .limit(filters.limit ?? 100);
};

export const upsertAttendance = async (db: DbExecutor, input: UpsertAttendanceInput): Promise<AttendanceRow> => {
  const [saved] = await upsertAttendanceBulk(db, [input]);
  if (!saved) throw new Error('No se pudo guardar la asistencia.');
  return saved;
};

export const upsertAttendanceBulk = async (
  db: DbExecutor,
  inputs: UpsertAttendanceInput[]
): Promise<AttendanceRow[]> => {
  if (inputs.length === 0) return [];
  const deduped = new Map<string, UpsertAttendanceInput>();
  for (const item of inputs) {
    deduped.set(`${item.workerId}|${item.dateKey}`, item);
  }
  const uniqueInputs = [...deduped.values()];
  const uniqueKeys = uniqueInputs.map(i => ({ workerId: i.workerId, dateKey: i.dateKey }));
  const uniqueWorkerIds = [...new Set(uniqueInputs.map(i => i.workerId))];

  const [catalogByCode, prevMap, workersMap] = await Promise.all([
    resolveCatalogEntries(db),
    findExistingRecordsByKeys(db, uniqueKeys),
    fetchWorkersMeta(db, uniqueWorkerIds),
  ]);

  const values = uniqueInputs.map(item => {
    const comment = normalizeOptional(item.comment);
    const reason = normalizeOptional(item.reason);
    const documentRef = normalizeOptional(item.documentRef);
    const requestedType = item.typeCode?.trim().toUpperCase();
    const catalogEntry = requestedType ? catalogByCode.get(requestedType) : undefined;
    if (requestedType && !catalogEntry) {
      throw new Error(`Código de novedad desconocido en catálogo: ${requestedType}`);
    }
    const status = (catalogEntry?.baseStatus as AttendanceStatus | undefined) ?? item.status ?? 'PRESENT';
    const typeCode = catalogEntry?.code ?? deriveDefaultTypeCode(status, comment);
    const workerMeta = workersMap.get(item.workerId);
    const section = normalizeOptional(item.section) ?? workerMeta?.section ?? null;

    return {
      workerId: item.workerId,
      dateKey: item.dateKey,
      status,
      typeCode,
      section,
      reason,
      comment,
      documentRef,
      updatedAt: new Date(),
      updatedBy: item.updatedBy ? item.updatedBy.slice(0, 80) : null,
      _source: item.source ?? 'MANUAL',
    };
  });

  const savedRows = await db
    .insert(attendanceRecords)
    .values(values.map(({ _source: _, ...row }) => row))
    .onConflictDoUpdate({
      target: [attendanceRecords.workerId, attendanceRecords.dateKey],
      set: {
        status: sql`excluded.status`,
        typeCode: sql`excluded.type_code`,
        section: sql`excluded.section`,
        reason: sql`excluded.reason`,
        // Explícitamente null cuando no hay comentario para no arrastrar observaciones previas.
        comment: sql`excluded.comment`,
        documentRef: sql`excluded.document_ref`,
        updatedAt: sql`excluded.updated_at`,
        updatedBy: sql`excluded.updated_by`,
      },
    })
    .returning();

  const historyEntries = values.map(v => {
    const prev = prevMap.get(`${v.workerId}|${v.dateKey}`);
    const workerMeta = workersMap.get(v.workerId);
    const action = v._source.startsWith('IMPORT')
      ? 'IMPORT'
      : v._source === 'ROLLBACK'
        ? 'ROLLBACK'
        : prev
          ? 'UPDATE'
          : 'CREATE';
    return {
      workerId: v.workerId,
      workerRut: workerMeta?.rut ?? '',
      workerName: workerMeta?.name ?? '',
      dateKey: v.dateKey,
      action,
      previousStatus: prev?.status ?? null,
      previousTypeCode: prev?.typeCode ?? null,
      previousComment: prev?.comment ?? null,
      newStatus: v.status,
      newTypeCode: v.typeCode,
      newReason: v.reason,
      newComment: v.comment,
      newDocumentRef: v.documentRef,
      section: v.section,
      changedBy: v.updatedBy,
      source: v._source,
    };
  });

  if (historyEntries.length > 0) {
    await db.insert(attendanceHistory).values(historyEntries);
  }

  return savedRows;
};

export const deleteAttendance = async (
  db: DbExecutor,
  workerId: string,
  dateKey: string,
  changedBy?: string,
  source = 'MANUAL'
): Promise<AttendanceRow | undefined> => {
  const prevMap = await findExistingRecordsByKeys(db, [{ workerId, dateKey }]);
  const prev = prevMap.get(`${workerId}|${dateKey}`);
  if (!prev) return undefined;

  const workersMap = await fetchWorkersMeta(db, [workerId]);
  const workerMeta = workersMap.get(workerId);

  const [row] = await db
    .delete(attendanceRecords)
    .where(and(eq(attendanceRecords.workerId, workerId), eq(attendanceRecords.dateKey, dateKey)))
    .returning();

  if (row) {
    await db.insert(attendanceHistory).values({
      workerId,
      workerRut: workerMeta?.rut ?? '',
      workerName: workerMeta?.name ?? '',
      dateKey,
      action: 'DELETE',
      previousStatus: row.status,
      previousTypeCode: row.typeCode ?? null,
      previousComment: row.comment ?? null,
      section: row.section ?? workerMeta?.section ?? null,
      changedBy: changedBy ? changedBy.slice(0, 80) : null,
      source,
    });
  }
  return row;
};

export const deleteAttendanceBulk = async (
  db: DbExecutor,
  items: { workerId: string; dateKey: string }[],
  changedBy?: string,
  source = 'BULK'
): Promise<number> => {
  if (items.length === 0) return 0;
  const workerIds = [...new Set(items.map(i => i.workerId))];
  const workersMap = await fetchWorkersMeta(db, workerIds);
  let deleted = 0;

  for (let i = 0; i < items.length; i += 250) {
    const chunk = items.slice(i, i + 250);
    const conditions = chunk.map(item =>
      and(eq(attendanceRecords.workerId, item.workerId), eq(attendanceRecords.dateKey, item.dateKey))
    );
    const where = conditions.length === 1 ? conditions[0] : or(...conditions);
    const rows = await db.delete(attendanceRecords).where(where).returning();
    deleted += rows.length;
    if (rows.length > 0) {
      await db.insert(attendanceHistory).values(
        rows.map(r => {
          const workerMeta = workersMap.get(r.workerId);
          return {
            workerId: r.workerId,
            workerRut: workerMeta?.rut ?? '',
            workerName: workerMeta?.name ?? '',
            dateKey: String(r.dateKey).slice(0, 10),
            action: source === 'ROLLBACK' ? 'ROLLBACK' : 'DELETE',
            previousStatus: r.status,
            previousTypeCode: r.typeCode ?? null,
            previousComment: r.comment ?? null,
            section: r.section ?? workerMeta?.section ?? null,
            changedBy: changedBy ? changedBy.slice(0, 80) : null,
            source,
          };
        })
      );
    }
  }
  return deleted;
};

export const getAttendanceSummary = async (db: AppDb, dateKey: string): Promise<AttendanceSummary> => {
  return db.transaction(async tx => {
    const [totalRow] = await tx
      .select({ value: count() })
      .from(workers)
      .where(eq(workers.active, true));
    const totalWorkers = Number(totalRow?.value ?? 0);

    const grouped = await tx
      .select({ status: attendanceRecords.status, value: count() })
      .from(attendanceRecords)
      .innerJoin(workers, eq(attendanceRecords.workerId, workers.id))
      .where(and(eq(attendanceRecords.dateKey, dateKey), eq(workers.active, true)))
      .groupBy(attendanceRecords.status);

    const byStatus = Object.fromEntries(
      ATTENDANCE_STATUSES.map(status => [status, 0])
    ) as Record<AttendanceStatus, number>;
    grouped.forEach(group => {
      if (ATTENDANCE_STATUSES.includes(group.status as AttendanceStatus)) {
        byStatus[group.status as AttendanceStatus] = Number(group.value);
      }
    });

    const marked = Object.values(byStatus).reduce((sum, value) => sum + value, 0);
    const present = byStatus.PRESENT + byStatus.LATE;
    return {
      date: dateKey,
      totalWorkers,
      marked,
      unmarked: Math.max(0, totalWorkers - marked),
      byStatus,
      attendanceRate: totalWorkers > 0 ? Math.round((present / totalWorkers) * 100) : 0,
    };
  });
};
