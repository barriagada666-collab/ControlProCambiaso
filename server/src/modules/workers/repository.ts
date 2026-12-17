import { and, asc, count, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import {
  attendanceHistory, attendanceRecords, importBatches, scheduleExceptions, workerAssignments,
  workerDeletionBackups, workers, type NewWorkerRow, type WorkerRow,
} from '../../db/schema.js';
import type { ListWorkersQuery } from './schemas.js';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete'>;

export interface PaginatedWorkers {
  data: WorkerRow[];
  total: number;
}

const ACCENTED_CHARS = 'áéíóúüñÁÉÍÓÚÜÑ';
const PLAIN_CHARS = 'aeiouunaeiouun';

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

const normalizeForSearch = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export const listWorkers = async (db: DbExecutor, query: ListWorkersQuery): Promise<PaginatedWorkers> => {
  const conditions: SQL[] = [];
  if (query.deleted === 'only') conditions.push(sql`${workers.deletedAt} is not null`);
  else if (query.deleted !== 'include') conditions.push(isNull(workers.deletedAt));
  if (query.active !== undefined) conditions.push(eq(workers.active, query.active === 'true'));
  if (query.section) conditions.push(sql`lower(${workers.section}) = lower(${query.section})`);
  if (query.department) conditions.push(sql`lower(${workers.department}) = lower(${query.department})`);
  if (query.search) {
    const normalized = normalizeForSearch(query.search);
    const term = `%${escapeLike(normalized)}%`;
    const compactRut = normalized.replace(/[^0-9k]/g, '');
    const rutTerm = compactRut ? `%${escapeLike(compactRut)}%` : null;
    const searchCondition = or(
      sql`translate(lower(${workers.name}), ${ACCENTED_CHARS}, ${PLAIN_CHARS}) LIKE ${term} ESCAPE '\\'`,
      sql`lower(${workers.rut}) LIKE ${term} ESCAPE '\\'`,
      ...(rutTerm ? [sql`replace(replace(lower(${workers.rut}), '.', ''), '-', '') LIKE ${rutTerm} ESCAPE '\\'`] : []),
      sql`translate(lower(${workers.section}), ${ACCENTED_CHARS}, ${PLAIN_CHARS}) LIKE ${term} ESCAPE '\\'`,
      sql`translate(lower(${workers.department}), ${ACCENTED_CHARS}, ${PLAIN_CHARS}) LIKE ${term} ESCAPE '\\'`
    );
    if (searchCondition) conditions.push(searchCondition);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [data, totalRows] = await Promise.all([
    db
      .select()
      .from(workers)
      .where(where)
      .orderBy(asc(workers.name))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ value: count() }).from(workers).where(where),
  ]);

  return { data, total: Number(totalRows[0]?.value ?? 0) };
};

export const findWorkerById = async (db: DbExecutor, id: string): Promise<WorkerRow | undefined> => {
  const [row] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);
  return row;
};

export const findByRut = async (db: DbExecutor, rut: string): Promise<WorkerRow | undefined> => {
  const [row] = await db.select().from(workers).where(eq(workers.rut, rut)).limit(1);
  return row;
};

export const findWorkerIdsIn = async (db: DbExecutor, ids: string[]): Promise<Set<string>> => {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: workers.id }).from(workers).where(inArray(workers.id, ids));
  return new Set(rows.map(r => r.id));
};

export const findWorkersForMatching = async (db: DbExecutor) =>
  db
    .select({
      id: workers.id,
      rut: workers.rut,
      name: workers.name,
      section: workers.section,
      jobTitle: workers.jobTitle,
      active: workers.active,
      deletedAt: workers.deletedAt,
    })
    .from(workers)
    .orderBy(asc(workers.name));

export const findExistingRutsIn = async (db: DbExecutor, ruts: string[]): Promise<Set<string>> => {
  if (ruts.length === 0) return new Set();
  const rows = await db.select({ rut: workers.rut }).from(workers).where(inArray(workers.rut, ruts));
  return new Set(rows.map(r => r.rut));
};

export const createWorker = async (db: DbExecutor, input: NewWorkerRow): Promise<WorkerRow> => {
  const [row] = await db.insert(workers).values(input).returning();
  if (!row) throw new Error('No se pudo crear el trabajador.');
  return row;
};

export const createWorkersBulk = async (db: DbExecutor, inputs: NewWorkerRow[]): Promise<WorkerRow[]> => {
  if (inputs.length === 0) return [];
  return db.insert(workers).values(inputs).onConflictDoNothing({ target: workers.rut }).returning();
};

export const updateWorker = async (
  db: DbExecutor,
  id: string,
  input: Partial<NewWorkerRow>
): Promise<WorkerRow | undefined> => {
  const [row] = await db
    .update(workers)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(workers.id, id))
    .returning();
  return row;
};

export const setWorkerActive = async (db: DbExecutor, id: string, active: boolean): Promise<WorkerRow | undefined> => {
  const [row] = await db
    .update(workers)
    .set({ active, updatedAt: new Date() })
    .where(eq(workers.id, id))
    .returning();
  return row;
};

export const bulkUpdateWorkers = async (
  db: DbExecutor,
  ids: string[],
  patch: Partial<Pick<NewWorkerRow, 'section' | 'department' | 'shift' | 'scheduleCode' | 'rotatingShiftCode' | 'active'>>
): Promise<WorkerRow[]> => {
  if (ids.length === 0) return [];
  return db
    .update(workers)
    .set({ ...patch, updatedAt: new Date() })
    .where(inArray(workers.id, ids))
    .returning();
};

export const deleteWorker = async (db: DbExecutor, id: string): Promise<WorkerRow | undefined> => {
  const [row] = await db.delete(workers).where(eq(workers.id, id)).returning();
  return row;
};

export const countWorkersBySection = async (db: DbExecutor, section: string): Promise<number> => {
  const [row] = await db
    .select({ value: count() })
    .from(workers)
    .where(eq(workers.section, section));
  return Number(row?.value ?? 0);
};

export const findWorkersByIds = async (db: DbExecutor, ids: string[]): Promise<WorkerRow[]> => {
  if (ids.length === 0) return [];
  return db.select().from(workers).where(inArray(workers.id, ids));
};

export interface WorkerDependencyCounts {
  attendanceRecords: number;
  attendanceHistory: number;
  workerAssignments: number;
  scheduleExceptions: number;
  importBatchReferences: number;
}

export const emptyDependencyCounts = (): WorkerDependencyCounts => ({
  attendanceRecords: 0,
  attendanceHistory: 0,
  workerAssignments: 0,
  scheduleExceptions: 0,
  importBatchReferences: 0,
});

/** Cuenta todas las relaciones conocidas de los trabajadores indicados, sin modificar nada. */
export const getWorkerDependencies = async (
  db: DbExecutor,
  ids: string[]
): Promise<Map<string, WorkerDependencyCounts>> => {
  const result = new Map(ids.map(id => [id, emptyDependencyCounts()]));
  if (ids.length === 0) return result;

  const [attendance, history, assignments, exceptions] = await Promise.all([
    db.select({ workerId: attendanceRecords.workerId, value: count() }).from(attendanceRecords)
      .where(inArray(attendanceRecords.workerId, ids)).groupBy(attendanceRecords.workerId),
    db.select({ workerId: attendanceHistory.workerId, value: count() }).from(attendanceHistory)
      .where(inArray(attendanceHistory.workerId, ids)).groupBy(attendanceHistory.workerId),
    db.select({ workerId: workerAssignments.workerId, value: count() }).from(workerAssignments)
      .where(inArray(workerAssignments.workerId, ids)).groupBy(workerAssignments.workerId),
    db.select({ workerId: scheduleExceptions.workerId, value: count() }).from(scheduleExceptions)
      .where(inArray(scheduleExceptions.workerId, ids)).groupBy(scheduleExceptions.workerId),
  ]);

  const apply = (rows: { workerId: string | null; value: number | bigint }[], key: keyof WorkerDependencyCounts) => {
    for (const row of rows) {
      const entry = row.workerId ? result.get(row.workerId) : undefined;
      if (entry) entry[key] = Number(row.value);
    }
  };
  apply(attendance, 'attendanceRecords');
  apply(history, 'attendanceHistory');
  apply(assignments, 'workerAssignments');
  apply(exceptions, 'scheduleExceptions');

  const batchConditions = ids.map(id => sql`position(${id} in ${importBatches.snapshotJson}) > 0`);
  const batchCondition = batchConditions.length === 1 ? batchConditions[0] : or(...batchConditions);
  const batches = await db
    .select({ snapshotJson: importBatches.snapshotJson })
    .from(importBatches)
    .where(batchCondition);
  for (const id of ids) {
    const entry = result.get(id);
    if (!entry) continue;
    entry.importBatchReferences = batches.filter(batch => batch.snapshotJson.includes(id)).length;
  }
  return result;
};

export const insertDeletionBackup = async (
  db: DbExecutor,
  input: {
    batchId: string;
    worker: WorkerRow;
    mode: 'LOGICAL' | 'PHYSICAL';
    payloadJson: string;
    reason: string;
    requestedBy: string;
  }
): Promise<void> => {
  await db.insert(workerDeletionBackups).values({
    batchId: input.batchId,
    workerId: input.worker.id,
    workerRut: input.worker.rut,
    workerName: input.worker.name,
    sectionName: input.worker.section,
    mode: input.mode,
    payloadJson: input.payloadJson,
    reason: input.reason,
    requestedBy: input.requestedBy,
  });
};

export const collectWorkerRelatedRecords = async (db: DbExecutor, ids: string[]) => {
  if (ids.length === 0) {
    return { attendance: [], assignments: [], exceptions: [], historyCount: 0 };
  }
  const [attendance, assignments, exceptions, history] = await Promise.all([
    db.select().from(attendanceRecords).where(inArray(attendanceRecords.workerId, ids)),
    db.select().from(workerAssignments).where(inArray(workerAssignments.workerId, ids)),
    db.select().from(scheduleExceptions).where(inArray(scheduleExceptions.workerId, ids)),
    db.select({ value: count() }).from(attendanceHistory).where(inArray(attendanceHistory.workerId, ids)),
  ]);
  return { attendance, assignments, exceptions, historyCount: Number(history[0]?.value ?? 0) };
};

export const softDeleteWorkers = async (db: DbExecutor, ids: string[]): Promise<WorkerRow[]> => {
  if (ids.length === 0) return [];
  return db
    .update(workers)
    .set({ active: false, deletedAt: new Date(), updatedAt: new Date() })
    .where(and(inArray(workers.id, ids), isNull(workers.deletedAt)))
    .returning();
};

export const hardDeleteWorkers = async (db: DbExecutor, ids: string[]): Promise<WorkerRow[]> => {
  if (ids.length === 0) return [];
  return db.delete(workers).where(inArray(workers.id, ids)).returning();
};

/** Anonimiza la bitácora histórica conservando fechas y estados para integridad estadística. */
export const anonymizeAttendanceHistory = async (db: DbExecutor, ids: string[]): Promise<number> => {
  if (ids.length === 0) return 0;
  const rows = await db
    .update(attendanceHistory)
    .set({ workerRut: '', workerName: 'ELIMINADO' })
    .where(inArray(attendanceHistory.workerId, ids))
    .returning({ id: attendanceHistory.id });
  return rows.length;
};
