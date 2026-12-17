import { and, asc, count, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { workers, type NewWorkerRow, type WorkerRow } from '../../db/schema.js';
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
