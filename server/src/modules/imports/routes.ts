import type { FastifyInstance } from 'fastify';
import { and, count, desc, eq } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { attendanceRecords, importBatches } from '../../db/schema.js';
import type { AttendanceStatus } from '../../domain/attendance.js';
import { formatRut } from '../../domain/rut.js';
import { requireRole } from '../../plugins/auth.js';
import { badRequest, conflict, notFound } from '../../plugins/errors.js';
import { appendConfigAudit } from '../schedules/repository.js';
import { ensureSection } from '../sections/repository.js';
import {
  deleteAttendanceBulk, findExistingRecordsByKeys, upsertAttendanceBulk,
} from '../attendance/repository.js';
import {
  createWorker, deleteWorker, findByRut, findWorkerIdsIn, findWorkersByIds, findWorkersForMatching, updateWorker,
} from '../workers/repository.js';
import { classifyCandidates } from './matching.js';
import { commitImportSchema, importBatchIdParamsSchema, importMatchPreviewSchema } from './schemas.js';

interface RollbackSnapshot {
  createdWorkerIds: string[];
  previousRecords: {
    workerId: string;
    dateKey: string;
    status: AttendanceStatus;
    typeCode?: string | null;
    section?: string | null;
    reason?: string | null;
    comment?: string | null;
    documentRef?: string | null;
    updatedBy?: string | null;
  }[];
  insertedKeys: { workerId: string; dateKey: string }[];
}

const stripSnapshot = <T extends { snapshotJson?: string }>(row: T) => {
  const { snapshotJson: _, ...rest } = row;
  return rest;
};

export const registerImportRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/imports', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async () => {
    const rows = await db
      .select()
      .from(importBatches)
      .orderBy(desc(importBatches.createdAt))
      .limit(100);
    return rows.map(stripSnapshot);
  });

  app.post('/api/imports/match-preview', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const input = importMatchPreviewSchema.parse(request.body);
    const workers = await findWorkersForMatching(db);
    return classifyCandidates(input.candidates, workers);
  });

  app.post('/api/imports/commit', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const input = commitImportSchema.parse(request.body);
    const actor = request.user?.username;
    const sourceTag = input.sourceType === 'OUTLOOK_TEXT' ? 'IMPORT_OUTLOOK' : 'IMPORT_FILE';

    try {
      const outcome = await db.transaction(async tx => {
        const createdWorkers = [];
        const createdWorkerIds: string[] = [];
        const workersByRut = new Map<string, string>();
        const reactivateIds = new Set(input.reactivateWorkerIds);
        const reactivatedWorkerIds: string[] = [];
        const blockedInactive: { rut: string; name: string; id: string }[] = [];

        const reactivateIfAuthorized = async (worker: { id: string; rut: string; name: string; active: boolean; deletedAt: Date | null }) => {
          if (worker.active && !worker.deletedAt) return true;
          if (!reactivateIds.has(worker.id)) {
            blockedInactive.push({ id: worker.id, rut: worker.rut, name: worker.name });
            return false;
          }
          if (!reactivatedWorkerIds.includes(worker.id)) {
            await updateWorker(tx, worker.id, { active: true, deletedAt: null });
            reactivatedWorkerIds.push(worker.id);
          }
          return true;
        };

        for (const wInput of input.newWorkers) {
          const formattedRut = formatRut(wInput.rut);
          const existing = await findByRut(tx, formattedRut);
          if (existing) {
            await reactivateIfAuthorized(existing);
            workersByRut.set(formattedRut, existing.id);
            continue;
          }
          const canonicalSection = await ensureSection(tx, wInput.section);
          const created = await createWorker(tx, {
            ...wInput,
            rut: formattedRut,
            section: canonicalSection,
            rotatingShiftCode: (wInput.rotatingShiftCode as 'A' | 'B' | 'C' | 'D' | null | undefined) ?? null,
          });
          createdWorkers.push(created);
          createdWorkerIds.push(created.id);
          workersByRut.set(formattedRut, created.id);
        }

        const resolvedInputs = [];
        for (const rec of input.records) {
          let workerId = rec.workerId;
          if (!workerId && rec.workerRut) {
            const formatted = formatRut(rec.workerRut);
            workerId = workersByRut.get(formatted);
            if (!workerId) {
              const found = await findByRut(tx, formatted);
              if (found) {
                workerId = found.id;
                workersByRut.set(formatted, found.id);
              }
            }
          }
          if (!workerId) {
            throw badRequest(`No se encontró el trabajador para la fecha ${rec.dateKey} (${rec.workerRut ?? 'sin RUT'}).`);
          }
          resolvedInputs.push({
            workerId,
            dateKey: rec.dateKey,
            status: rec.status,
            typeCode: rec.typeCode,
            section: rec.section,
            reason: rec.reason,
            comment: rec.comment,
            documentRef: rec.documentRef,
            scheduleCode: rec.scheduleCode,
            rotatingShiftCode: rec.rotatingShiftCode ?? undefined,
            periodEndDate: rec.periodEndDate,
            scheduledHours: rec.scheduledHours,
            workedHours: rec.workedHours,
            actualStartTime: rec.actualStartTime,
            actualEndTime: rec.actualEndTime,
            lateMinutes: rec.lateMinutes,
            earlyExitMinutes: rec.earlyExitMinutes,
            exitMode: rec.exitMode,
            authorizedBy: rec.authorizedBy,
            notifiedBy: rec.notifiedBy,
            authorizedException: rec.authorizedException,
            updatedBy: actor,
            source: sourceTag,
          });
        }

        const allIds = [...new Set(resolvedInputs.map(r => r.workerId))];
        const workerRows = await findWorkersByIds(tx, allIds);
        const existingWorkerIds = new Set(workerRows.map(row => row.id));
        const missingWorkerIds = allIds.filter(id => !existingWorkerIds.has(id));
        if (missingWorkerIds.length > 0) {
          throw notFound(`Trabajador(es) no encontrado(s): ${missingWorkerIds.slice(0, 5).join(', ')}`);
        }
        for (const worker of workerRows) await reactivateIfAuthorized(worker);
        if (blockedInactive.length > 0) {
          const unique = [...new Map(blockedInactive.map(w => [w.id, w])).values()];
          throw conflict(
            `Hay ${unique.length} trabajador(es) inactivo(s) en la importación: ${unique
              .slice(0, 5)
              .map(w => `${w.rut} ${w.name}`)
              .join(', ')}. Autoriza su reactivación o excluye esos registros.`
          );
        }

        const dedupedKeys = new Map<string, { workerId: string; dateKey: string }>();
        resolvedInputs.forEach(r => dedupedKeys.set(`${r.workerId}|${r.dateKey}`, { workerId: r.workerId, dateKey: r.dateKey }));
        const keyList = [...dedupedKeys.values()];
        const prevMap = await findExistingRecordsByKeys(tx, keyList);

        const previousRecords: RollbackSnapshot['previousRecords'] = [];
        const insertedKeys: RollbackSnapshot['insertedKeys'] = [];
        for (const k of keyList) {
          const prev = prevMap.get(`${k.workerId}|${k.dateKey}`);
          if (prev) {
            previousRecords.push({
              workerId: prev.workerId,
              dateKey: String(prev.dateKey).slice(0, 10),
              status: prev.status as AttendanceStatus,
              typeCode: prev.typeCode,
              section: prev.section,
              reason: prev.reason,
              comment: prev.comment,
              documentRef: prev.documentRef,
              updatedBy: prev.updatedBy,
            });
          } else {
            insertedKeys.push(k);
          }
        }

        const appliedRecords = await upsertAttendanceBulk(tx, resolvedInputs);
        const snapshot: RollbackSnapshot = { createdWorkerIds, previousRecords, insertedKeys };

        const [batch] = await tx
          .insert(importBatches)
          .values({
            sourceType: input.sourceType,
            sourceName: input.sourceName,
            rawExcerpt: input.rawExcerpt?.slice(0, 4000) ?? null,
            importedBy: actor ? actor.slice(0, 80) : null,
            acceptedCount: appliedRecords.length,
            rejectedCount: input.rejectedCount,
            modifiedCount: input.modifiedCount,
            createdWorkersCount: createdWorkers.length,
            status: 'APPLIED',
            snapshotJson: JSON.stringify(snapshot),
          })
          .returning();

        await appendConfigAudit(tx, {
          entityType: 'IMPORT_BATCH',
          entityId: batch.id,
          action: 'IMPORT_COMMIT',
          previousConfig: {
            sourceType: input.sourceType,
            sourceName: input.sourceName,
            recordsRequested: resolvedInputs.length,
            newWorkersRequested: input.newWorkers.length,
          },
          newConfig: {
            recordsApplied: appliedRecords.length,
            workersCreated: createdWorkers.length,
            workersReactivated: reactivatedWorkerIds.length,
            rejected: input.rejectedCount,
            modified: input.modifiedCount,
          },
          changedBy: actor ?? null,
        });

        return {
          batch: stripSnapshot(batch),
          createdWorkers,
          reactivatedWorkerIds,
          appliedRecords,
        };
      });

      return reply.code(201).send(outcome);
    } catch (error) {
      if (error instanceof Error && error.message.includes('Código de novedad desconocido')) {
        throw badRequest(error.message);
      }
      throw error;
    }
  });

  app.post('/api/imports/:id/rollback', { preHandler: requireRole('ADMIN') }, async request => {
    const { id } = importBatchIdParamsSchema.parse(request.params);
    const actor = request.user?.username;

    return db.transaction(async tx => {
      // Toma atómica del lote en APPLIED para evitar doble reversión concurrente.
      const [claimed] = await tx
        .update(importBatches)
        .set({
          status: 'ROLLED_BACK',
          rolledBackAt: new Date(),
          rolledBackBy: actor ? actor.slice(0, 80) : null,
        })
        .where(and(eq(importBatches.id, id), eq(importBatches.status, 'APPLIED')))
        .returning();
      if (!claimed) {
        const [exists] = await tx.select({ status: importBatches.status }).from(importBatches).where(eq(importBatches.id, id)).limit(1);
        if (!exists) throw notFound('Lote de importación no encontrado.');
        throw conflict('Este lote ya fue revertido anteriormente.');
      }

      const snapshot = JSON.parse(claimed.snapshotJson || '{}') as Partial<RollbackSnapshot>;
      const previousRecords = Array.isArray(snapshot.previousRecords) ? snapshot.previousRecords : [];
      const insertedKeys = Array.isArray(snapshot.insertedKeys) ? snapshot.insertedKeys : [];
      const createdWorkerIds = Array.isArray(snapshot.createdWorkerIds) ? snapshot.createdWorkerIds : [];

      if (previousRecords.length > 0) {
        const existingWorkerIds = await findWorkerIdsIn(tx, [...new Set(previousRecords.map(p => p.workerId))]);
        const restorable = previousRecords.filter(p => existingWorkerIds.has(p.workerId));
        if (restorable.length > 0) {
          await upsertAttendanceBulk(
            tx,
            restorable.map(p => ({
              workerId: p.workerId,
              dateKey: p.dateKey,
              status: p.status,
              typeCode: p.typeCode ?? undefined,
              section: p.section ?? undefined,
              reason: p.reason ?? undefined,
              comment: p.comment ?? undefined,
              documentRef: p.documentRef ?? undefined,
              updatedBy: actor,
              source: 'ROLLBACK',
            }))
          );
        }
      }

      const deletedRecordsCount = await deleteAttendanceBulk(tx, insertedKeys, actor, 'ROLLBACK');

      let removedWorkersCount = 0;
      for (const workerId of createdWorkerIds) {
        const [remaining] = await tx
          .select({ value: count() })
          .from(attendanceRecords)
          .where(eq(attendanceRecords.workerId, workerId));
        if (Number(remaining?.value ?? 0) === 0) {
          const removed = await deleteWorker(tx, workerId);
          if (removed) removedWorkersCount++;
        }
      }

      const [updatedBatch] = await tx.select().from(importBatches).where(eq(importBatches.id, id)).limit(1);

      return {
        batch: stripSnapshot(updatedBatch ?? claimed),
        restoredCount: previousRecords.length,
        deletedRecordsCount,
        removedWorkersCount,
      };
    });
  });
};
