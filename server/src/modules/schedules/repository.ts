import { and, asc, count, desc, eq, isNull } from 'drizzle-orm';
import { ensureSection } from '../sections/repository.js';
import type { AppDb } from '../../db/client.js';
import {
  chileanHolidays,
  configurationAuditLogs,
  scheduleExceptions,
  sectionSchedules,
  sectionShiftConfigs,
  sections,
  workerAssignments,
  workers,
  workSchedules,
  type ChileanHolidayRow,
  type ConfigurationAuditRow,
  type ScheduleExceptionRow,
  type SectionScheduleRow,
  type SectionShiftConfigRow,
  type WorkerAssignmentRow,
  type WorkScheduleRow,
} from '../../db/schema.js';
import { generateOfficialChileanHolidays } from '../../domain/chileanHolidays.js';
import {
  DEFAULT_WORK_SCHEDULES,
  getInitialSectionSchedulePreset,
  ROTATING_SHIFT_CODES,
  SCHEDULE_CODE_TO_WORKER_SHIFT,
  type RotatingShiftCode,
  type SectionHolidayPolicy,
  type WeeklyScheduleMatrix,
  type WorkScheduleCode,
} from '../../domain/scheduleEngine.js';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete'>;

export interface NormalizedSectionSchedule {
  id: string;
  sectionName: string;
  weeklyMatrix: WeeklyScheduleMatrix;
  holidayPolicy: SectionHolidayPolicy;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  notes: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface NormalizedShiftConfig {
  id: string;
  sectionName: string;
  shiftCode: RotatingShiftCode;
  name: string;
  workingDays: number[];
  restDays: number[];
  allowedSchedules: WorkScheduleCode[];
  rotationCycle: {
    cycleDays: number;
    sequence: (WorkScheduleCode | 'LIB')[];
    workDaysCount: number;
    restDaysCount: number;
    notes?: string;
  };
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
  notes: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

const safeJsonParse = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const formatSectionScheduleRow = (row: SectionScheduleRow): NormalizedSectionSchedule => {
  const preset = getInitialSectionSchedulePreset(row.sectionName);
  return {
    id: row.id,
    sectionName: row.sectionName,
    weeklyMatrix: safeJsonParse<WeeklyScheduleMatrix>(row.weeklyMatrix, preset.weeklyMatrix),
    holidayPolicy: safeJsonParse<SectionHolidayPolicy>(row.holidayPolicy, preset.holidayPolicy),
    validFrom: row.validFrom ? String(row.validFrom).slice(0, 10) : null,
    validTo: row.validTo ? String(row.validTo).slice(0, 10) : null,
    active: row.active,
    notes: row.notes ?? null,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    updatedBy: row.updatedBy ?? null,
  };
};

export const formatShiftConfigRow = (row: SectionShiftConfigRow): NormalizedShiftConfig => ({
  id: row.id,
  sectionName: row.sectionName,
  shiftCode: row.shiftCode as RotatingShiftCode,
  name: row.name,
  workingDays: safeJsonParse<number[]>(row.workingDays, []),
  restDays: safeJsonParse<number[]>(row.restDays, []),
  allowedSchedules: safeJsonParse<WorkScheduleCode[]>(row.allowedSchedules, []),
  rotationCycle: safeJsonParse(row.rotationCycle, {
    cycleDays: 7,
    sequence: ['MANANA'],
    workDaysCount: 5,
    restDaysCount: 2,
  }),
  validFrom: row.validFrom ? String(row.validFrom).slice(0, 10) : null,
  validTo: row.validTo ? String(row.validTo).slice(0, 10) : null,
  active: row.active,
  notes: row.notes ?? null,
  updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  updatedBy: row.updatedBy ?? null,
});

export const formatWorkScheduleRow = (row: WorkScheduleRow) => ({
  code: row.code as WorkScheduleCode,
  name: row.name,
  startTime: row.startTime,
  endTime: row.endTime,
  durationMinutes: row.durationMinutes,
  crossesMidnight: row.crossesMidnight,
  enabled: row.enabled,
  color: row.color,
  validFrom: row.validFrom ? String(row.validFrom).slice(0, 10) : null,
  validTo: row.validTo ? String(row.validTo).slice(0, 10) : null,
  updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  updatedBy: row.updatedBy ?? null,
});

export const formatHolidayRow = (row: ChileanHolidayRow) => ({
  id: row.id,
  dateKey: String(row.dateKey).slice(0, 10),
  year: row.year,
  name: row.name,
  holidayType: row.holidayType,
  territorialScope: row.territorialScope,
  irrenunciable: row.irrenunciable,
  movable: row.movable,
  source: row.source,
  sourceUpdatedAt: row.sourceUpdatedAt instanceof Date ? row.sourceUpdatedAt.toISOString() : String(row.sourceUpdatedAt),
});

export const formatExceptionRow = (row: ScheduleExceptionRow) => ({
  id: row.id,
  dateKey: String(row.dateKey).slice(0, 10),
  scope: row.scope as 'SECTION' | 'WORKER',
  sectionName: row.sectionName ?? null,
  workerId: row.workerId ?? null,
  workStatus: row.workStatus as 'WORKS' | 'RESTS',
  allowedSchedules: safeJsonParse<WorkScheduleCode[]>(row.allowedSchedules, []),
  shiftCode: (row.shiftCode as RotatingShiftCode | null) ?? null,
  reason: row.reason,
  legalWarningAck: row.legalWarningAck,
  authorizedBy: row.authorizedBy,
  validFrom: row.validFrom ? String(row.validFrom).slice(0, 10) : null,
  validTo: row.validTo ? String(row.validTo).slice(0, 10) : null,
  createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
});

export const formatAssignmentRow = (row: WorkerAssignmentRow) => ({
  id: row.id,
  workerId: row.workerId,
  sectionName: row.sectionName,
  shiftCode: (row.shiftCode as RotatingShiftCode | null) ?? null,
  scheduleCode: row.scheduleCode as WorkScheduleCode,
  workingDays: safeJsonParse<number[]>(row.workingDays, []),
  restDays: safeJsonParse<number[]>(row.restDays, []),
  validFrom: String(row.validFrom).slice(0, 10),
  validTo: row.validTo ? String(row.validTo).slice(0, 10) : null,
  isException: row.isException,
  authorizedBy: row.authorizedBy ?? null,
  reason: row.reason ?? null,
  active: row.active,
  createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  createdBy: row.createdBy ?? null,
});

export const formatAuditRow = (row: ConfigurationAuditRow) => ({
  id: row.id,
  entityType: row.entityType,
  entityId: row.entityId,
  sectionName: row.sectionName ?? null,
  action: row.action,
  previousConfig: safeJsonParse(row.previousJson, null),
  newConfig: safeJsonParse(row.newJson, null),
  reason: row.reason ?? null,
  changedBy: row.changedBy ?? null,
  changedAt: row.changedAt instanceof Date ? row.changedAt.toISOString() : String(row.changedAt),
});

export const appendConfigAudit = async (
  db: DbExecutor,
  entry: {
    entityType: string;
    entityId: string;
    sectionName?: string | null;
    action: string;
    previousConfig?: unknown;
    newConfig?: unknown;
    reason?: string | null;
    changedBy?: string | null;
  }
): Promise<void> => {
  await db.insert(configurationAuditLogs).values({
    entityType: entry.entityType,
    entityId: entry.entityId,
    sectionName: entry.sectionName ?? null,
    action: entry.action,
    previousJson: entry.previousConfig !== undefined ? JSON.stringify(entry.previousConfig) : null,
    newJson: entry.newConfig !== undefined ? JSON.stringify(entry.newConfig) : null,
    reason: entry.reason ?? null,
    changedBy: entry.changedBy ?? null,
  });
};

export const ensureDefaultWorkSchedules = async (db: DbExecutor): Promise<void> => {
  await db
    .insert(workSchedules)
    .values(
      DEFAULT_WORK_SCHEDULES.map(item => ({
        code: item.code,
        name: item.name,
        startTime: item.startTime,
        endTime: item.endTime,
        durationMinutes: item.durationMinutes,
        crossesMidnight: item.crossesMidnight,
        enabled: item.enabled,
        color: item.color,
        validFrom: item.validFrom,
        validTo: item.validTo,
        updatedBy: 'system',
      }))
    )
    .onConflictDoNothing({ target: workSchedules.code });
};

/** Asegura programación inicial independiente para las secciones existentes sin sobreescribir configuraciones editadas. */
export const ensureAllSectionSchedules = async (db: DbExecutor): Promise<void> => {
  const existingSections = await db.select().from(sections).orderBy(asc(sections.name));
  if (existingSections.length === 0) return;

  const existingScheds = await db.select({ sectionName: sectionSchedules.sectionName }).from(sectionSchedules);
  const existingSet = new Set(existingScheds.map(s => s.sectionName.toLowerCase()));

  for (const sec of existingSections) {
    if (!existingSet.has(sec.name.toLowerCase())) {
      const preset = getInitialSectionSchedulePreset(sec.name);
      await db
        .insert(sectionSchedules)
        .values({
          sectionName: sec.name,
          weeklyMatrix: JSON.stringify(preset.weeklyMatrix),
          holidayPolicy: JSON.stringify(preset.holidayPolicy),
          active: true,
          notes: `Configuración inicial de ${sec.name}`,
          updatedBy: 'system',
        })
        .onConflictDoNothing({ target: sectionSchedules.sectionName });

      // Asegurar entradas neutras configurables para Turnos A, B, C y D por sección sin asumir días/jornadas iguales
      const baseMatrixDays = (Object.entries(preset.weeklyMatrix) as Array<[string, { isRestDay: boolean; morning: boolean; afternoon: boolean; night: boolean }]>)
        .filter(([, cell]) => !cell.isRestDay)
        .map(([d]) => Number(d));
      const baseRestDays = [0, 1, 2, 3, 4, 5, 6].filter(d => !baseMatrixDays.includes(d));
      const firstEnabled = preset.weeklyMatrix['1'];
      const enabledList: WorkScheduleCode[] = [];
      if (firstEnabled?.morning) enabledList.push('MANANA');
      if (firstEnabled?.afternoon) enabledList.push('TARDE');
      if (firstEnabled?.night) enabledList.push('NOCHE');

      await db
        .insert(sectionShiftConfigs)
        .values(
          ROTATING_SHIFT_CODES.map(code => ({
            sectionName: sec.name,
            shiftCode: code,
            name: `Turno ${code}`,
            workingDays: JSON.stringify(baseMatrixDays),
            restDays: JSON.stringify(baseRestDays),
            allowedSchedules: JSON.stringify(enabledList),
            rotationCycle: JSON.stringify({
              cycleDays: 7,
              sequence: enabledList.length > 0 ? [enabledList[0]] : ['MANANA'],
              workDaysCount: baseMatrixDays.length,
              restDaysCount: baseRestDays.length,
            }),
            active: true,
            updatedBy: 'system',
          }))
        )
        .onConflictDoNothing();
    }
  }
};

export const ensureOfficialChileanHolidays = async (db: DbExecutor, years: number[]): Promise<number> => {
  let synced = 0;
  for (const year of years) {
    const specs = generateOfficialChileanHolidays(year);
    if (specs.length === 0) continue;
    const inserted = await db
      .insert(chileanHolidays)
      .values(specs.map(s => ({ ...s, sourceUpdatedAt: new Date() })))
      .onConflictDoNothing()
      .returning({ id: chileanHolidays.id });
    synced += inserted.length;
  }
  return synced;
};

export const getPlanningBootstrap = async (db: DbExecutor, includeAudit = true) => {
  const [wsCountRow] = await db.select({ value: count() }).from(workSchedules);
  if (Number(wsCountRow?.value ?? 0) === 0) {
    await ensureDefaultWorkSchedules(db);
  }
  await ensureAllSectionSchedules(db);
  const currentYear = new Date().getFullYear();
  const [holidayCountRow] = await db
    .select({ value: count() })
    .from(chileanHolidays)
    .where(eq(chileanHolidays.year, currentYear));
  if (Number(holidayCountRow?.value ?? 0) === 0) {
    await ensureOfficialChileanHolidays(db, [currentYear - 1, currentYear, currentYear + 1]);
  }

  const [wsRows, ssRows, scRows, holidayRows, exRows, assignRows, auditRows] = await Promise.all([
    db.select().from(workSchedules).orderBy(asc(workSchedules.startTime)),
    db.select().from(sectionSchedules).orderBy(asc(sectionSchedules.sectionName)),
    db.select().from(sectionShiftConfigs).orderBy(asc(sectionShiftConfigs.sectionName), asc(sectionShiftConfigs.shiftCode)),
    db.select().from(chileanHolidays).orderBy(asc(chileanHolidays.dateKey)),
    db.select().from(scheduleExceptions).orderBy(desc(scheduleExceptions.dateKey)),
    db.select().from(workerAssignments).orderBy(desc(workerAssignments.validFrom)),
    includeAudit
      ? db.select().from(configurationAuditLogs).orderBy(desc(configurationAuditLogs.changedAt)).limit(150)
      : Promise.resolve([]),
  ]);

  return {
    workSchedules: wsRows.map(formatWorkScheduleRow),
    sectionSchedules: ssRows.map(formatSectionScheduleRow),
    shiftConfigs: scRows.map(formatShiftConfigRow),
    holidays: holidayRows.map(formatHolidayRow),
    exceptions: exRows.map(formatExceptionRow),
    assignments: assignRows.map(formatAssignmentRow),
    auditLogs: auditRows.map(formatAuditRow),
  };
};

export const upsertWorkerAssignmentTx = async (
  tx: DbExecutor,
  params: {
    workerId: string;
    sectionName?: string;
    shiftCode: RotatingShiftCode | null;
    scheduleCode: WorkScheduleCode;
    workingDays: number[];
    restDays: number[];
    validFrom: string;
    validTo: string | null;
    isException: boolean;
    reason?: string;
    actor?: string;
  }
) => {
  const [worker] = await tx.select().from(workers).where(eq(workers.id, params.workerId)).limit(1);
  if (!worker) return null;

  const rawSection = params.sectionName?.trim() || worker.section;
  const targetSection = await ensureSection(tx, rawSection);

  // Cerrar asignación previa abierta sin tocar registros históricos de asistencia
  const prevOpen = await tx
    .select()
    .from(workerAssignments)
    .where(and(eq(workerAssignments.workerId, params.workerId), eq(workerAssignments.active, true), isNull(workerAssignments.validTo)));

  if (prevOpen.length > 0) {
    await tx
      .update(workerAssignments)
      .set({ active: false, validTo: params.validFrom, updatedAt: new Date() })
      .where(and(eq(workerAssignments.workerId, params.workerId), eq(workerAssignments.active, true), isNull(workerAssignments.validTo)));
  }

  const [created] = await tx
    .insert(workerAssignments)
    .values({
      workerId: params.workerId,
      sectionName: targetSection,
      shiftCode: params.shiftCode,
      scheduleCode: params.scheduleCode,
      workingDays: JSON.stringify(params.workingDays),
      restDays: JSON.stringify(params.restDays),
      validFrom: params.validFrom,
      validTo: params.validTo,
      isException: params.isException,
      authorizedBy: params.isException ? (params.actor ?? 'admin') : null,
      reason: params.reason?.trim() || null,
      active: true,
      createdBy: params.actor ?? 'admin',
    })
    .returning();

  // Sincronizar campos actuales de worker preservando shift legacy
  const legacyShift = SCHEDULE_CODE_TO_WORKER_SHIFT[params.scheduleCode];
  await tx
    .update(workers)
    .set({
      section: targetSection,
      scheduleCode: params.scheduleCode,
      shift: legacyShift,
      rotatingShiftCode: params.shiftCode,
      updatedAt: new Date(),
    })
    .where(eq(workers.id, params.workerId));

  await appendConfigAudit(tx, {
    entityType: 'WORKER_ASSIGNMENT',
    entityId: params.workerId,
    sectionName: targetSection,
    action: 'ASSIGN',
    previousConfig: {
      section: worker.section,
      scheduleCode: worker.scheduleCode,
      rotatingShiftCode: worker.rotatingShiftCode,
    },
    newConfig: {
      section: targetSection,
      scheduleCode: params.scheduleCode,
      shiftCode: params.shiftCode,
      workingDays: params.workingDays,
      validFrom: params.validFrom,
      validTo: params.validTo,
      isException: params.isException,
    },
    reason: params.reason ?? null,
    changedBy: params.actor ?? null,
  });

  return formatAssignmentRow(created);
};
