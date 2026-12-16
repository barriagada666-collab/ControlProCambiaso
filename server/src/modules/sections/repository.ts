import { asc, eq, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import { sections, type SectionRow } from '../../db/schema';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete'>;

export const listSections = async (db: DbExecutor): Promise<SectionRow[]> =>
  db.select().from(sections).orderBy(asc(sections.name));

export const findSectionById = async (db: DbExecutor, id: string): Promise<SectionRow | undefined> => {
  const [row] = await db.select().from(sections).where(eq(sections.id, id)).limit(1);
  return row;
};

export const findSectionByName = async (db: DbExecutor, name: string): Promise<SectionRow | undefined> => {
  const trimmed = name.trim();
  const [row] = await db
    .select()
    .from(sections)
    .where(sql`lower(${sections.name}) = lower(${trimmed})`)
    .limit(1);
  return row;
};

export const createSection = async (db: DbExecutor, name: string): Promise<SectionRow> => {
  const [row] = await db.insert(sections).values({ name: name.trim() }).returning();
  if (!row) throw new Error('No se pudo crear la sección.');
  return row;
};

/** Crea la sección si no existe (case-insensitive) y devuelve el nombre canónico. */
export const ensureSection = async (db: DbExecutor, name: string): Promise<string> => {
  const trimmed = name.trim();
  const existing = await findSectionByName(db, trimmed);
  if (existing) return existing.name;

  await db.insert(sections).values({ name: trimmed }).onConflictDoNothing();
  const created = await findSectionByName(db, trimmed);
  return created?.name ?? trimmed;
};

export const updateSectionName = async (db: DbExecutor, id: string, name: string): Promise<SectionRow | undefined> => {
  const [row] = await db
    .update(sections)
    .set({ name: name.trim() })
    .where(eq(sections.id, id))
    .returning();
  return row;
};

export const deleteSection = async (db: DbExecutor, id: string): Promise<SectionRow | undefined> => {
  const [row] = await db.delete(sections).where(eq(sections.id, id)).returning();
  return row;
};
