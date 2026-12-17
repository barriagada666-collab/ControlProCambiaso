import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../../db/client';
import { attendanceRecords, attendanceTypes, sections, workers } from '../../db/schema';
import { ATTENDANCE_STATUSES } from '../../domain/attendance';
import { isValidDateKey } from '../../domain/dates';
import { formatRut } from '../../domain/rut';
import { requireRole } from '../../plugins/auth';
import { createCatalogSchema } from '../catalog/schemas';
import { ensureSection } from '../sections/repository';
import { upsertAttendanceBulk } from '../attendance/repository';
import { createWorker, findByRut } from '../workers/repository';
import { createWorkerSchema } from '../workers/schemas';

const restoreSchema = z.object({
  sections: z.array(z.string().trim().min(1).max(80)).default([]),
  catalog: z.array(
    createCatalogSchema.extend({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{1,30}$/) })
  ).default([]),
  workers: z.array(createWorkerSchema).default([]),
  attendance: z.array(
    z.object({
      workerRut: z.string().trim().min(7).max(20),
      dateKey: z.string().refine(isValidDateKey, 'Fecha inválida'),
      status: z.enum(ATTENDANCE_STATUSES),
      typeCode: z.string().trim().toUpperCase().max(30).optional(),
      section: z.string().trim().max(80).optional(),
      reason: z.string().trim().max(300).optional(),
      comment: z.string().trim().max(500).optional(),
      documentRef: z.string().trim().max(250).optional(),
    })
  ).default([]),
});

export const registerBackupRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/backup/export', { preHandler: requireRole('ADMIN') }, async () => {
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

      for (const item of input.catalog) {
        await tx
          .insert(attendanceTypes)
          .values({ ...item, isSystem: false })
          .onConflictDoUpdate({
            target: attendanceTypes.code,
            set: {
              name: item.name,
              shortCode: item.shortCode.toUpperCase(),
              baseStatus: item.baseStatus,
              color: item.color,
              requiresReason: item.requiresReason,
              requiresDocument: item.requiresDocument,
              countsAsAbsence: item.countsAsAbsence,
              active: item.active,
              sortOrder: item.sortOrder,
              updatedAt: new Date(),
            },
          });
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
            updatedBy: actor,
            source: 'MANUAL',
          });
        }
      }

      const restoredAttendance = await upsertAttendanceBulk(tx, toUpsert);
      return {
        restoredWorkers,
        restoredAttendance: restoredAttendance.length,
        restoredCatalog: input.catalog.length,
      };
    });
  });
};
