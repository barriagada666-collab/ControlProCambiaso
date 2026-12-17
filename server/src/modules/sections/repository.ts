import { asc, eq, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import {
  attendanceHistory,
  attendanceRecords,
  configurationAuditLogs,
  scheduleExceptions,
  sections,
  workerAssignments,
  type SectionRow,
} from '../../db/schema.js';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete'>;

/** Paleta de colores únicos por sección (distinta a estados L/M/A/V/P). */
export const SECTION_COLOR_PALETTE = [
  '#0284c7',
  '#7c3aed',
  '#0891b2',
  '#0d9488',
  '#4338ca',
  '#475569',
  '#1d4ed8',
  '#6d28d9',
  '#0f766e',
  '#0369a1',
  '#3730a3',
  '#4c1d95',
] as const;

export const DEFAULT_SECTION_COLORS: Record<string, string> = {
  'extrusión': '#0284c7',
  'extrusion': '#0284c7',
  'sellado': '#7c3aed',
  'alusa': '#0891b2',
  'recuperado': '#0d9488',
  'mantenimiento': '#475569',
  'bodega': '#4338ca',
};

const pickUnusedColor = (name: string, usedColors: Set<string>): string => {
  const canonical = DEFAULT_SECTION_COLORS[name.trim().toLowerCase()];
  if (canonical && !usedColors.has(canonical.toLowerCase())) {
    return canonical;
  }
  const unused = SECTION_COLOR_PALETTE.find(c => !usedColors.has(c.toLowerCase()));
  if (unused) return unused;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return SECTION_COLOR_PALETTE[Math.abs(hash) % SECTION_COLOR_PALETTE.length] ?? '#0284c7';
};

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

export const createSection = async (db: DbExecutor, name: string, requestedColor?: string): Promise<SectionRow> => {
  const cleanName = name.trim();
  let color = requestedColor?.trim().toLowerCase();
  if (!color) {
    const existing = await listSections(db);
    const used = new Set(existing.map(s => s.color.toLowerCase()));
    color = pickUnusedColor(cleanName, used);
  }
  const [row] = await db.insert(sections).values({ name: cleanName, color }).returning();
  if (!row) throw new Error('No se pudo crear la sección.');
  return row;
};

/** Crea la sección si no existe (case-insensitive) con color único y devuelve el nombre canónico. */
export const ensureSection = async (db: DbExecutor, name: string): Promise<string> => {
  const trimmed = name.trim();
  const existing = await findSectionByName(db, trimmed);
  if (existing) return existing.name;

  const all = await listSections(db);
  const used = new Set(all.map(s => s.color.toLowerCase()));
  const color = pickUnusedColor(trimmed, used);

  await db.insert(sections).values({ name: trimmed, color }).onConflictDoNothing();
  const created = await findSectionByName(db, trimmed);
  return created?.name ?? trimmed;
};

export const updateSection = async (
  db: DbExecutor,
  id: string,
  patch: { name?: string; color?: string; previousName?: string }
): Promise<SectionRow | undefined> => {
  const setValues: { name?: string; color?: string } = {};
  if (patch.name !== undefined) setValues.name = patch.name.trim();
  if (patch.color !== undefined) setValues.color = patch.color.trim().toLowerCase();

  const [row] = await db
    .update(sections)
    .set(setValues)
    .where(eq(sections.id, id))
    .returning();

  if (row && patch.name && patch.previousName && patch.previousName !== row.name) {
    await db
      .update(attendanceRecords)
      .set({ section: row.name })
      .where(sql`lower(${attendanceRecords.section}) = lower(${patch.previousName})`);
    await db
      .update(attendanceHistory)
      .set({ section: row.name })
      .where(sql`lower(${attendanceHistory.section}) = lower(${patch.previousName})`);
    await db
      .update(workerAssignments)
      .set({ sectionName: row.name })
      .where(sql`lower(${workerAssignments.sectionName}) = lower(${patch.previousName})`);
    await db
      .update(scheduleExceptions)
      .set({ sectionName: row.name })
      .where(sql`lower(${scheduleExceptions.sectionName}) = lower(${patch.previousName})`);
    await db
      .update(configurationAuditLogs)
      .set({ sectionName: row.name })
      .where(sql`lower(${configurationAuditLogs.sectionName}) = lower(${patch.previousName})`);
  }

  return row;
};

export const deleteSection = async (db: DbExecutor, id: string): Promise<SectionRow | undefined> => {
  const [row] = await db.delete(sections).where(eq(sections.id, id)).returning();
  return row;
};
