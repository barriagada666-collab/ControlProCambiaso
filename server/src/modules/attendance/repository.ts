import { and, asc, count, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import { attendanceRecords, workers, type AttendanceRow } from '../../db/schema';
import { ATTENDANCE_STATUSES, type AttendanceStatus } from '../../domain/attendance';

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

export const listAttendance = async (db: AppDb, filters: AttendanceFilters): Promise<AttendanceRow[]> => {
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

export const upsertAttendance = async (db: AppDb, input: UpsertAttendanceInput): Promise<AttendanceRow> => {
  const [row] = await db
    .insert(attendanceRecords)
    .values({
      workerId: input.workerId,
      dateKey: input.dateKey,
      status: input.status,
      comment: input.comment,
      updatedBy: input.updatedBy,
    })
    .onConflictDoUpdate({
      target: [attendanceRecords.workerId, attendanceRecords.dateKey],
      set: {
        status: input.status,
        comment: input.comment,
        updatedAt: new Date(),
        updatedBy: input.updatedBy,
      },
    })
    .returning();
  if (!row) throw new Error('No se pudo guardar la asistencia.');
  return row;
};

export const deleteAttendance = async (db: AppDb, workerId: string, dateKey: string): Promise<AttendanceRow | undefined> => {
  const [row] = await db
    .delete(attendanceRecords)
    .where(and(eq(attendanceRecords.workerId, workerId), eq(attendanceRecords.dateKey, dateKey)))
    .returning();
  return row;
};

export const getAttendanceSummary = async (db: AppDb, dateKey: string): Promise<AttendanceSummary> => {
  const [totalRow] = await db
    .select({ value: count() })
    .from(workers)
    .where(eq(workers.active, true));
  const totalWorkers = Number(totalRow?.value ?? 0);

  const grouped = await db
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
};
