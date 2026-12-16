import { and, asc, count, eq, ilike, or, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import { workers, type NewWorkerRow, type WorkerRow } from '../../db/schema';
import type { ListWorkersQuery } from './schemas';

export interface PaginatedWorkers {
  data: WorkerRow[];
  total: number;
}

export const listWorkers = async (db: AppDb, query: ListWorkersQuery): Promise<PaginatedWorkers> => {
  const conditions: SQL[] = [];
  if (query.active !== undefined) conditions.push(eq(workers.active, query.active === 'true'));
  if (query.section) conditions.push(eq(workers.section, query.section));
  if (query.search) {
    const term = `%${query.search}%`;
    const searchCondition = or(
      ilike(workers.name, term),
      ilike(workers.rut, term),
      ilike(workers.section, term)
    );
    if (searchCondition) conditions.push(searchCondition);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const data = await db
    .select()
    .from(workers)
    .where(where)
    .orderBy(asc(workers.name))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);

  const [totalRow] = await db.select({ value: count() }).from(workers).where(where);

  return { data, total: Number(totalRow?.value ?? 0) };
};

export const findWorkerById = async (db: AppDb, id: string): Promise<WorkerRow | undefined> => {
  const [row] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);
  return row;
};

export const findByRut = async (db: AppDb, rut: string): Promise<WorkerRow | undefined> => {
  const [row] = await db.select().from(workers).where(eq(workers.rut, rut)).limit(1);
  return row;
};

export const createWorker = async (db: AppDb, input: NewWorkerRow): Promise<WorkerRow> => {
  const [row] = await db.insert(workers).values(input).returning();
  if (!row) throw new Error('No se pudo crear el trabajador.');
  return row;
};

export const updateWorker = async (
  db: AppDb,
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

export const setWorkerActive = async (db: AppDb, id: string, active: boolean): Promise<WorkerRow | undefined> => {
  const [row] = await db
    .update(workers)
    .set({ active, updatedAt: new Date() })
    .where(eq(workers.id, id))
    .returning();
  return row;
};

export const countWorkersBySection = async (db: AppDb, section: string): Promise<number> => {
  const [row] = await db
    .select({ value: count() })
    .from(workers)
    .where(eq(workers.section, section));
  return Number(row?.value ?? 0);
};
