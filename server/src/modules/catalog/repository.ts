import { and, asc, eq, ne, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { attendanceTypes, type AttendanceTypeRow, type NewAttendanceTypeRow } from '../../db/schema.js';
import { DEFAULT_ATTENDANCE_TYPES } from '../../domain/attendance.js';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update'>;

export const listAttendanceTypes = async (db: DbExecutor, activeOnly?: boolean): Promise<AttendanceTypeRow[]> => {
  const conditions: SQL[] = [];
  if (activeOnly !== undefined) conditions.push(eq(attendanceTypes.active, activeOnly));
  return db
    .select()
    .from(attendanceTypes)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(attendanceTypes.sortOrder), asc(attendanceTypes.name));
};

export const findAttendanceTypeById = async (db: DbExecutor, id: string): Promise<AttendanceTypeRow | undefined> => {
  const [row] = await db.select().from(attendanceTypes).where(eq(attendanceTypes.id, id)).limit(1);
  return row;
};

export const findAttendanceTypeByCode = async (db: DbExecutor, code: string): Promise<AttendanceTypeRow | undefined> => {
  const [row] = await db.select().from(attendanceTypes).where(eq(attendanceTypes.code, code)).limit(1);
  return row;
};

export const findAttendanceTypeByName = async (
  db: DbExecutor,
  name: string,
  excludeId?: string
): Promise<AttendanceTypeRow | undefined> => {
  const cond = excludeId
    ? and(sql`lower(${attendanceTypes.name}) = lower(${name.trim()})`, ne(attendanceTypes.id, excludeId))
    : sql`lower(${attendanceTypes.name}) = lower(${name.trim()})`;
  const [row] = await db.select().from(attendanceTypes).where(cond).limit(1);
  return row;
};

export const createAttendanceType = async (db: DbExecutor, input: NewAttendanceTypeRow): Promise<AttendanceTypeRow> => {
  const [row] = await db.insert(attendanceTypes).values(input).returning();
  if (!row) throw new Error('No se pudo crear el tipo de novedad.');
  return row;
};

export const updateAttendanceType = async (
  db: DbExecutor,
  id: string,
  patch: Partial<NewAttendanceTypeRow>
): Promise<AttendanceTypeRow | undefined> => {
  const [row] = await db
    .update(attendanceTypes)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(attendanceTypes.id, id))
    .returning();
  return row;
};

export const ensureDefaultCatalog = async (db: DbExecutor): Promise<void> => {
  await db.insert(attendanceTypes).values(DEFAULT_ATTENDANCE_TYPES).onConflictDoNothing({ target: attendanceTypes.code });
};
