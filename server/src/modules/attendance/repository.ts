import { and, asc, count, eq, gte, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import { attendanceRecords, workers, type AttendanceRow } from '../../db/schema';
import { ATTENDANCE_STATUSES, type AttendanceStatus } from '../../domain/attendance';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'delete'>;

export interface AttendanceFilters {
  from?: string;
  to?: string;
  workerId?: string;
}

export interface UpsertAttendanceInput {
  workerId: string;
  dateKey: string;
  status: AttendanceStatus;
  comment?: string;
  updatedBy?: string;
}

export interface AttendanceSummary {
  date: string;
  totalWorkers: number;
  marked: number;
  unmarked: number;
  byStatus: Record<AttendanceStatus, number>;
  attendanceRate: number;
}

const normalizeComment = (comment?: string): string | null => {
  const trimmed = comment?.trim();
  return trimmed ? trimmed : null;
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

export const upsertAttendance = async (db: DbExecutor, input: UpsertAttendanceInput): Promise<AttendanceRow> => {
  const comment = normalizeComment(input.comment);
  const updatedBy = input.updatedBy ? input.updatedBy.slice(0, 80) : null;
  const [row] = await db
    .insert(attendanceRecords)
    .values({
      workerId: input.workerId,
      dateKey: input.dateKey,
      status: input.status,
      comment,
      updatedBy,
    })
    .onConflictDoUpdate({
      target: [attendanceRecords.workerId, attendanceRecords.dateKey],
      set: {
        status: input.status,
        // Explícitamente null cuando no hay comentario para no arrastrar observaciones previas.
        comment,
        updatedAt: new Date(),
        updatedBy,
      },
    })
    .returning();
  if (!row) throw new Error('No se pudo guardar la asistencia.');
  return row;
};

export const upsertAttendanceBulk = async (
  db: DbExecutor,
  inputs: UpsertAttendanceInput[]
): Promise<AttendanceRow[]> => {
  if (inputs.length === 0) return [];
  // Deduplicar por (workerId, dateKey) conservando el último registro para evitar conflicto múltiple en ON CONFLICT DO UPDATE.
  const deduped = new Map<string, UpsertAttendanceInput>();
  for (const item of inputs) {
    deduped.set(`${item.workerId}|${item.dateKey}`, item);
  }
  const values = [...deduped.values()].map(item => ({
    workerId: item.workerId,
    dateKey: item.dateKey,
    status: item.status,
    comment: normalizeComment(item.comment),
    updatedAt: new Date(),
    updatedBy: item.updatedBy ? item.updatedBy.slice(0, 80) : null,
  }));

  return db
    .insert(attendanceRecords)
    .values(values)
    .onConflictDoUpdate({
      target: [attendanceRecords.workerId, attendanceRecords.dateKey],
      set: {
        status: sql`excluded.status`,
        comment: sql`excluded.comment`,
        updatedAt: sql`excluded.updated_at`,
        updatedBy: sql`excluded.updated_by`,
      },
    })
    .returning();
};

export const deleteAttendance = async (db: DbExecutor, workerId: string, dateKey: string): Promise<AttendanceRow | undefined> => {
  const [row] = await db
    .delete(attendanceRecords)
    .where(and(eq(attendanceRecords.workerId, workerId), eq(attendanceRecords.dateKey, dateKey)))
    .returning();
  return row;
};

export const deleteAttendanceBulk = async (
  db: DbExecutor,
  items: { workerId: string; dateKey: string }[]
): Promise<number> => {
  if (items.length === 0) return 0;
  let deleted = 0;
  // Agrupar en bloques para mantener SQL parametrizado acotado.
  for (let i = 0; i < items.length; i += 250) {
    const chunk = items.slice(i, i + 250);
    const conditions = chunk.map(item =>
      and(eq(attendanceRecords.workerId, item.workerId), eq(attendanceRecords.dateKey, item.dateKey))
    );
    const where = conditions.length === 1 ? conditions[0] : or(...conditions);
    const rows = await db.delete(attendanceRecords).where(where).returning({ id: attendanceRecords.id });
    deleted += rows.length;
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
