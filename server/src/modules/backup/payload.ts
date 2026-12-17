import { asc } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { attendanceRecords, attendanceTypes, sections, workers } from '../../db/schema.js';

type DbExecutor = Pick<AppDb, 'select'>;

const safeParseComp = (raw?: string | null): Record<string, unknown> | undefined => {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Respaldo integral reutilizado por la exportación y por las operaciones destructivas. */
export const buildBackupPayload = async (db: DbExecutor) => {
  const [sectionRows, catalogRows, workerRows, attendanceRows] = await Promise.all([
    db.select().from(sections).orderBy(asc(sections.name)),
    db.select().from(attendanceTypes).orderBy(asc(attendanceTypes.sortOrder), asc(attendanceTypes.name)),
    db.select().from(workers).orderBy(asc(workers.name)),
    db.select().from(attendanceRecords).orderBy(asc(attendanceRecords.dateKey)),
  ]);

  const rutById = new Map(workerRows.map(w => [w.id, w.rut]));
  return {
    version: 'controlpro-backup-v1',
    exportedAt: new Date().toISOString(),
    sections: sectionRows.map(s => s.name),
    catalog: catalogRows.map(c => ({
      code: c.code,
      name: c.name,
      shortCode: c.shortCode,
      baseStatus: c.baseStatus,
      category: c.category,
      statisticalTreatment: c.statisticalTreatment,
      allowsPeriod: c.allowsPeriod,
      requiresAuthorization: c.requiresAuthorization,
      requiresSchedule: c.requiresSchedule,
      color: c.color,
      requiresReason: c.requiresReason,
      requiresDocument: c.requiresDocument,
      countsAsAbsence: c.countsAsAbsence,
      active: c.active,
      sortOrder: c.sortOrder,
    })),
    workers: workerRows.map(w => ({
      rut: w.rut,
      name: w.name,
      section: w.section,
      department: w.department,
      jobTitle: w.jobTitle,
      hireDate: String(w.hireDate).slice(0, 10),
      active: w.active,
      shift: w.shift,
      scheduleCode: w.scheduleCode,
      rotatingShiftCode: w.rotatingShiftCode,
    })),
    attendance: attendanceRows
      .map(a => ({
        workerRut: rutById.get(a.workerId) ?? '',
        dateKey: String(a.dateKey).slice(0, 10),
        status: a.status,
        typeCode: a.typeCode ?? undefined,
        section: a.section ?? undefined,
        reason: a.reason ?? undefined,
        comment: a.comment ?? undefined,
        documentRef: a.documentRef ?? undefined,
        scheduleCode: a.scheduleCode ?? undefined,
        rotatingShiftCode: (a.rotatingShiftCode as 'A' | 'B' | 'C' | 'D' | null | undefined) ?? undefined,
        periodEndDate: a.periodEndDate ? String(a.periodEndDate).slice(0, 10) : undefined,
        scheduledStartTime: a.scheduledStartTime ?? undefined,
        scheduledEndTime: a.scheduledEndTime ?? undefined,
        scheduledHours: a.scheduledMinutes != null ? Math.round((a.scheduledMinutes / 60) * 100) / 100 : undefined,
        workedHours: a.workedMinutes != null ? Math.round((a.workedMinutes / 60) * 100) / 100 : undefined,
        actualStartTime: a.actualStartTime ?? undefined,
        actualEndTime: a.actualEndTime ?? undefined,
        lateMinutes: a.lateMinutes ?? undefined,
        earlyExitMinutes: a.earlyExitMinutes ?? undefined,
        exitMode: a.exitMode ?? undefined,
        crossesMidnight: a.crossesMidnight || undefined,
        authorizedBy: a.authorizedBy ?? undefined,
        notifiedBy: a.notifiedBy ?? undefined,
        notifiedAt: a.notifiedAt ?? undefined,
        compensatoryData: safeParseComp(a.compensatoryData),
      }))
      .filter(a => a.workerRut),
  };
};

export type BackupPayload = Awaited<ReturnType<typeof buildBackupPayload>>;
