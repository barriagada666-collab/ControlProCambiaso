import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../../db/client.js';
import {
  attendanceRecords,
  attendanceTypes,
  sections,
  workers,
} from '../../db/schema.js';
import { ATTENDANCE_STATUSES, OFFICIAL_ATTENDANCE_CODES } from '../../domain/attendance.js';
import { isValidDateKey } from '../../domain/dates.js';
import { formatRut, getRutError } from '../../domain/rut.js';
import { WORK_SCHEDULE_CODES } from '../../domain/scheduleEngine.js';
import { requireRole } from '../../plugins/auth.js';
import { createCatalogSchema } from '../catalog/schemas.js';
import { ensureSection } from '../sections/repository.js';
import { upsertAttendanceBulk } from '../attendance/repository.js';
import { createWorker, findByRut } from '../workers/repository.js';
import { createWorkerSchema } from '../workers/schemas.js';
import { appendConfigAudit } from '../schedules/repository.js';

const OFFICIAL_CODE_SET = new Set<string>(OFFICIAL_ATTENDANCE_CODES);
const hhMmOptional = z.string().trim().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional();

const restoreAttendanceItemSchema = z.object({
  workerRut: z.string().trim().min(7).max(20).refine(v => !getRutError(v), 'RUT inválido en asistencia.'),
  dateKey: z.string().refine(isValidDateKey, 'Fecha inválida'),
  status: z.enum(ATTENDANCE_STATUSES),
  typeCode: z.string().trim().toUpperCase().max(30).optional(),
  section: z.string().trim().max(80).optional(),
  reason: z.string().trim().max(300).optional(),
  comment: z.string().trim().max(500).optional(),
  documentRef: z.string().trim().max(250).optional(),
  scheduleCode: z.enum(WORK_SCHEDULE_CODES).optional(),
  rotatingShiftCode: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
  periodEndDate: z.string().refine(isValidDateKey).optional(),
  scheduledStartTime: hhMmOptional,
  scheduledEndTime: hhMmOptional,
  scheduledHours: z.coerce.number().min(0).max(24).optional(),
  workedHours: z.coerce.number().min(0).max(24).optional(),
  actualStartTime: hhMmOptional,
  actualEndTime: hhMmOptional,
  lateMinutes: z.coerce.number().int().min(0).max(1440).optional(),
  earlyExitMinutes: z.coerce.number().int().min(0).max(1440).optional(),
  exitMode: z.enum(['EARLY_EXIT', 'TEMPORARY_EXIT']).optional(),
  crossesMidnight: z.boolean().optional(),
  authorizedBy: z.string().trim().max(80).optional(),
  notifiedBy: z.string().trim().max(120).optional(),
  notifiedAt: z.string().trim().max(40).optional(),
  compensatoryData: z.record(z.string(), z.unknown()).optional(),
}).strict();

const restoreSchema = z.object({
  version: z.string().max(40).optional(),
  exportedAt: z.string().max(60).optional(),
  sections: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
  catalog: z.array(
    createCatalogSchema.extend({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{1,30}$/) })
  ).max(200).default([]),
  workers: z.array(createWorkerSchema).max(5000).default([]),
  attendance: z.array(restoreAttendanceItemSchema).max(50000).default([]),
}).strict();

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

export const registerBackupRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/backup/export', { preHandler: requireRole('ADMIN') }, async request => {
    const [sectionRows, catalogRows, workerRows, attendanceRows] = await Promise.all([
      db.select().from(sections).orderBy(asc(sections.name)),
      db.select().from(attendanceTypes).orderBy(asc(attendanceTypes.sortOrder), asc(attendanceTypes.name)),
      db.select().from(workers).orderBy(asc(workers.name)),
      db.select().from(attendanceRecords).orderBy(asc(attendanceRecords.dateKey)),
    ]);

    await appendConfigAudit(db, {
      entityType: 'BACKUP',
      entityId: `backup-export-${Date.now()}`,
      action: 'EXPORT_JSON',
      newConfig: { workers: workerRows.length, attendance: attendanceRows.length },
      changedBy: request.user?.username ?? 'admin',
      reason: 'Exportación de respaldo integral JSON',
    });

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
      attendance: attendanceRows.map(a => ({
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
      })).filter(a => a.workerRut),
    };
  });

  app.post('/api/backup/restore', { preHandler: requireRole('ADMIN') }, async request => {
    const input = restoreSchema.parse(request.body);
    const actor = request.user?.username;

    return db.transaction(async tx => {
      for (const name of input.sections) {
        await ensureSection(tx, name);
      }

      let restoredCatalog = 0;
      for (const item of input.catalog) {
        // Proteger definiciones oficiales centrales de ser degradadas durante restauración.
        if (OFFICIAL_CODE_SET.has(item.code.toUpperCase())) continue;
        await tx
          .insert(attendanceTypes)
          .values({
            ...item,
            shortCode: item.shortCode.toUpperCase(),
            isSystem: false,
          })
          .onConflictDoUpdate({
            target: attendanceTypes.code,
            set: {
              name: item.name,
              shortCode: item.shortCode.toUpperCase(),
              baseStatus: item.baseStatus,
              category: item.category ?? 'Otro',
              statisticalTreatment: item.statisticalTreatment ?? 'ASISTENCIA_NORMAL',
              allowsPeriod: item.allowsPeriod,
              requiresAuthorization: item.requiresAuthorization,
              requiresSchedule: item.requiresSchedule,
              color: item.color,
              requiresReason: item.requiresReason,
              requiresDocument: item.requiresDocument,
              countsAsAbsence: item.countsAsAbsence,
              active: item.active,
              sortOrder: item.sortOrder,
              updatedAt: new Date(),
            },
          });
        restoredCatalog++;
      }

      const rutToId = new Map<string, string>();
      let restoredWorkers = 0;
      for (const w of input.workers) {
        const rut = formatRut(w.rut);
        const sectionName = await ensureSection(tx, w.section);
        const existing = await findByRut(tx, rut);
        if (existing) {
          await tx
            .update(workers)
            .set({
              name: w.name,
              section: sectionName,
              department: w.department,
              jobTitle: w.jobTitle,
              hireDate: w.hireDate,
              shift: w.shift,
              scheduleCode: w.scheduleCode ?? existing.scheduleCode,
              rotatingShiftCode: w.rotatingShiftCode !== undefined ? w.rotatingShiftCode : existing.rotatingShiftCode,
              active: w.active,
              updatedAt: new Date(),
            })
            .where(eq(workers.id, existing.id));
          rutToId.set(rut, existing.id);
        } else {
          const created = await createWorker(tx, { ...w, rut, section: sectionName });
          rutToId.set(rut, created.id);
        }
        restoredWorkers++;
      }

      const toUpsert = [];
      let skippedAttendance = 0;
      for (const a of input.attendance) {
        const rut = formatRut(a.workerRut);
        let workerId = rutToId.get(rut);
        if (!workerId) {
          const found = await findByRut(tx, rut);
          if (found) {
            workerId = found.id;
            rutToId.set(rut, workerId);
          }
        }
        if (workerId) {
          toUpsert.push({
            workerId,
            dateKey: a.dateKey,
            status: a.status,
            typeCode: a.typeCode,
            section: a.section,
            reason: a.reason,
            comment: a.comment,
            documentRef: a.documentRef,
            scheduleCode: a.scheduleCode,
            rotatingShiftCode: a.rotatingShiftCode,
            periodEndDate: a.periodEndDate,
            scheduledStartTime: a.scheduledStartTime,
            scheduledEndTime: a.scheduledEndTime,
            scheduledHours: a.scheduledHours,
            workedHours: a.workedHours,
            actualStartTime: a.actualStartTime,
            actualEndTime: a.actualEndTime,
            lateMinutes: a.lateMinutes,
            earlyExitMinutes: a.earlyExitMinutes,
            exitMode: a.exitMode,
            crossesMidnight: a.crossesMidnight,
            authorizedBy: a.authorizedBy,
            notifiedBy: a.notifiedBy,
            notifiedAt: a.notifiedAt,
            compensatoryData: a.compensatoryData,
            updatedBy: actor,
            source: 'MANUAL' as const,
          });
        } else {
          skippedAttendance++;
        }
      }

      const restoredAttendance = await upsertAttendanceBulk(tx, toUpsert);
      await appendConfigAudit(tx, {
        entityType: 'BACKUP',
        entityId: `backup-restore-${Date.now()}`,
        action: 'RESTORE',
        newConfig: { restoredWorkers, restoredAttendance: restoredAttendance.length, skippedAttendance, restoredCatalog },
        changedBy: actor ?? 'admin',
        reason: 'Restauración de respaldo JSON',
      });
      return {
        restoredWorkers,
        restoredAttendance: restoredAttendance.length,
        skippedAttendance,
        restoredCatalog,
      };
    });
  });
};
