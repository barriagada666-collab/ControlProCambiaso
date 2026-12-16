import { asc, eq } from 'drizzle-orm';
import type { AppDb } from '../../db/client';
import { sections, type SectionRow } from '../../db/schema';

export const listSections = async (db: AppDb): Promise<SectionRow[]> =>
  db.select().from(sections).orderBy(asc(sections.name));

export const findSectionById = async (db: AppDb, id: string): Promise<SectionRow | undefined> => {
  const [row] = await db.select().from(sections).where(eq(sections.id, id)).limit(1);
  return row;
};

export const findSectionByName = async (db: AppDb, name: string): Promise<SectionRow | undefined> => {
  const [row] = await db.select().from(sections).where(eq(sections.name, name)).limit(1);
  return row;
};

export const createSection = async (db: AppDb, name: string): Promise<SectionRow> => {
  const [row] = await db.insert(sections).values({ name }).returning();
  if (!row) throw new Error('No se pudo crear la sección.');
  return row;
};

/** Crea la sección si no existe (al registrar o importar trabajadores). */
export const ensureSection = async (db: AppDb, name: string): Promise<void> => {
  await db.insert(sections).values({ name }).onConflictDoNothing();
};

export const deleteSection = async (db: AppDb, id: string): Promise<SectionRow | undefined> => {
  const [row] = await db.delete(sections).where(eq(sections.id, id)).returning();
  return row;
};
