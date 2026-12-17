import { and, asc, count, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import {
  attendanceHistory, attendanceRecords, attendanceTypes, workers,
  type AttendanceHistoryRow, type AttendanceRow,
} from '../../db/schema.js';
import {
  ATTENDANCE_STATUSES,
  fallbackCodeFromStatus,
  normalizeOfficialCode,
  type AttendanceStatus,
} from '../../domain/attendance.js';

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
  scheduleCode?: string;
  rotatingShiftCode?: string | null;
  periodEndDate?: string;
  scheduledStartTime?: string;
  scheduledEndTime?: string;
  scheduledHours?: number;
  workedHours?: number;
  actualStartTime?: string;
  actualEndTime?: string;
  lateMinutes?: number;
  earlyExitMinutes?: number;
  exitMode?: 'EARLY_EXIT' | 'TEMPORARY_EXIT';
  crossesMidnight?: boolean;
  authorizedException?: boolean;
  authorizedBy?: string;
  notifiedBy?: string;
  notifiedAt?: string;
  compensatoryData?: Record<string, unknown>;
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
    const normalized = requestedType ? normalizeOfficialCode(requestedType) : null;

    let typeCode: string;
    let status: AttendanceStatus;
    let originalCode: string | null = null;

    if (normalized) {
      typeCode = normalized.officialCode;
      status = normalized.entry.baseStatus;
      originalCode = normalized.normalizedFromVariant ? normalized.originalCode : null;
    } else if (requestedType) {
      const catalogEntry = catalogByCode.get(requestedType);
      if (!catalogEntry) {
        throw new Error(`Código de novedad desconocido en catálogo: ${requestedType}`);
      }
      typeCode = catalogEntry.code;
      status = catalogEntry.baseStatus as AttendanceStatus;
    } else {
      status = item.status ?? 'PRESENT';
      typeCode = fallbackCodeFromStatus(status, Boolean(comment));
    }

    const workerMeta = workersMap.get(item.workerId);
    const section = normalizeOptional(item.section) ?? workerMeta?.section ?? null;

    return {
      workerId: item.workerId,
      dateKey: item.dateKey,
      status,
      typeCode,
      originalCode,
      periodEndDate: item.periodEndDate ?? null,
      section,
      reason,
      comment,
      documentRef,
      scheduleCode: item.scheduleCode ?? null,
      rotatingShiftCode: item.rotatingShiftCode ?? null,
      scheduledStartTime: normalizeOptional(item.scheduledStartTime),
      scheduledEndTime: normalizeOptional(item.scheduledEndTime),
      scheduledMinutes: item.scheduledHours !== undefined ? Math.round(item.scheduledHours * 60) : null,
      workedMinutes: item.workedHours !== undefined ? Math.round(item.workedHours * 60) : null,
      actualStartTime: normalizeOptional(item.actualStartTime),
      actualEndTime: normalizeOptional(item.actualEndTime),
      lateMinutes: item.lateMinutes ?? null,
      earlyExitMinutes: item.earlyExitMinutes ?? null,
      exitMode: item.exitMode ?? null,
      crossesMidnight: Boolean(item.crossesMidnight ?? item.scheduleCode === 'NOCHE'),
      authorizedException: Boolean(item.authorizedException),
      authorizedBy: normalizeOptional(item.authorizedBy),
      notifiedBy: normalizeOptional(item.notifiedBy),
      notifiedAt: normalizeOptional(item.notifiedAt),
      isConfidentialMedical: typeCode === 'LIC',
      compensatoryData: item.compensatoryData ? JSON.stringify(item.compensatoryData) : null,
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
        originalCode: sql`excluded.original_code`,
        periodEndDate: sql`excluded.period_end_date`,
        section: sql`excluded.section`,
        reason: sql`excluded.reason`,
        // Explícitamente null cuando no hay comentario para no arrastrar observaciones previas.
        comment: sql`excluded.comment`,
        documentRef: sql`excluded.document_ref`,
        scheduleCode: sql`excluded.schedule_code`,
        rotatingShiftCode: sql`excluded.rotating_shift_code`,
        scheduledStartTime: sql`excluded.scheduled_start_time`,
        scheduledEndTime: sql`excluded.scheduled_end_time`,
        scheduledMinutes: sql`excluded.scheduled_minutes`,
        workedMinutes: sql`excluded.worked_minutes`,
        actualStartTime: sql`excluded.actual_start_time`,
        actualEndTime: sql`excluded.actual_end_time`,
        lateMinutes: sql`excluded.late_minutes`,
        earlyExitMinutes: sql`excluded.early_exit_minutes`,
        exitMode: sql`excluded.exit_mode`,
        crossesMidnight: sql`excluded.crosses_midnight`,
        authorizedException: sql`excluded.authorized_exception`,
        authorizedBy: sql`excluded.authorized_by`,
        notifiedBy: sql`excluded.notified_by`,
        notifiedAt: sql`excluded.notified_at`,
        isConfidentialMedical: sql`excluded.is_confidential_medical`,
        compensatoryData: sql`excluded.compensatory_data`,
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
      originalCode: v.originalCode,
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
