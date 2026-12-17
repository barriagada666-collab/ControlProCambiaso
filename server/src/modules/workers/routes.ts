import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client.js';
import { formatRut } from '../../domain/rut.js';
import { requireRole } from '../../plugins/auth.js';
import { badRequest, conflict, notFound } from '../../plugins/errors.js';
import { ensureSection } from '../sections/repository.js';
import { appendConfigAudit } from '../schedules/repository.js';
import {
  anonymizeAttendanceHistory, bulkUpdateWorkers, collectWorkerRelatedRecords, createWorker, createWorkersBulk,
  deleteWorker, emptyDependencyCounts, findByRut, findExistingRutsIn, findWorkerById, findWorkersByIds,
  getWorkerDependencies, hardDeleteWorkers, insertDeletionBackup, listWorkers, setWorkerActive,
  softDeleteWorkers, updateWorker,
} from './repository.js';
import {
  bulkCreateWorkersSchema, bulkUpdateWorkersSchema, createWorkerSchema, listWorkersQuerySchema,
  syncWorkerScheduleFields, updateWorkerSchema, workerDeletionExecuteSchema, workerDeletionPreviewSchema,
  workerIdParamsSchema,
} from './schemas.js';

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete'>;

const buildDeletionPreview = async (db: DbExecutor, ids: string[]) => {
  const found = await findWorkersByIds(db, ids);
  const foundIds = new Set(found.map(worker => worker.id));
  const dependencies = await getWorkerDependencies(db, found.map(worker => worker.id));

  const items = found.map(worker => {
    const deps = dependencies.get(worker.id) ?? emptyDependencyCounts();
    const totalRelations =
      deps.attendanceRecords + deps.attendanceHistory + deps.workerAssignments + deps.scheduleExceptions;
    const warnings: string[] = [];
    if (deps.attendanceHistory > 0) warnings.push('Existe bitácora histórica de asistencia: se anonimiza por defecto.');
    if (deps.importBatchReferences > 0) warnings.push('Referenciado en lotes de importación: los lotes no se modifican.');
    if (worker.deletedAt) warnings.push('Ya tiene eliminación lógica registrada.');
    return {
      id: worker.id,
      rut: worker.rut,
      name: worker.name,
      section: worker.section,
      active: worker.active,
      deletedAt: worker.deletedAt,
      dependencies: deps,
      totalRelations,
      recommendedMode: totalRelations > 0 ? 'LOGICAL' : 'PHYSICAL',
      warnings,
    };
  });

  const totals = items.reduce(
    (acc, item) => ({
      attendanceRecords: acc.attendanceRecords + item.dependencies.attendanceRecords,
      attendanceHistory: acc.attendanceHistory + item.dependencies.attendanceHistory,
      workerAssignments: acc.workerAssignments + item.dependencies.workerAssignments,
      scheduleExceptions: acc.scheduleExceptions + item.dependencies.scheduleExceptions,
      importBatchReferences: acc.importBatchReferences + item.dependencies.importBatchReferences,
    }),
    emptyDependencyCounts()
  );

  return {
    generatedAt: new Date().toISOString(),
    requestedCount: ids.length,
    foundCount: items.length,
    missingIds: ids.filter(id => !foundIds.has(id)),
    workers: items,
    totals,
    confirmation: {
      logical: `DESACTIVAR ${items.length}`,
      physical: `ELIMINAR ${items.length}`,
    },
  };
};

export const registerWorkerRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/workers', async request => {
    const query = listWorkersQuerySchema.parse(request.query);
    const { data, total } = await listWorkers(db, query);
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  });

  app.get('/api/workers/:id', async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const worker = await findWorkerById(db, id);
    if (!worker) throw notFound('Trabajador no encontrado.');
    return worker;
  });

  app.post('/api/workers', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const input = createWorkerSchema.parse(request.body);
    const rut = formatRut(input.rut);
    const synced = syncWorkerScheduleFields({ shift: input.shift, scheduleCode: input.scheduleCode });
    const worker = await db.transaction(async tx => {
      if (await findByRut(tx, rut)) throw conflict('Ya existe un trabajador con ese RUT.');
      const sectionName = await ensureSection(tx, input.section);
      const created = await createWorker(tx, {
        ...input,
        ...synced,
        rut,
        section: sectionName,
        rotatingShiftCode: (input.rotatingShiftCode as 'A' | 'B' | 'C' | 'D' | null | undefined) ?? null,
      });
      await appendConfigAudit(tx, {
        entityType: 'WORKER',
        entityId: created.id,
        sectionName: created.section,
        action: 'CREATE',
        newConfig: { rut: created.rut, name: created.name, section: created.section, shift: created.shift },
        changedBy: request.user?.username ?? 'system',
      });
      return created;
    });
    return reply.code(201).send(worker);
  });

  app.post('/api/workers/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { workers: items } = bulkCreateWorkersSchema.parse(request.body);
    const result = await db.transaction(async tx => {
      const seen = new Set<string>();
      const normalized = [];
      const skipped: { rut: string; reason: string }[] = [];

      for (const item of items) {
        const rut = formatRut(item.rut);
        if (seen.has(rut)) {
          skipped.push({ rut, reason: 'RUT duplicado en el lote.' });
          continue;
        }
        seen.add(rut);
        normalized.push({ ...item, rut });
      }

      const existingRuts = await findExistingRutsIn(tx, normalized.map(item => item.rut));
      const sectionCache = new Map<string, string>();
      const toInsert = [];

      for (const item of normalized) {
        if (existingRuts.has(item.rut)) {
          skipped.push({ rut: item.rut, reason: 'Ya existe un trabajador con ese RUT.' });
          continue;
        }
        const sectionKey = item.section.trim().toLowerCase();
        let canonicalSection = sectionCache.get(sectionKey);
        if (!canonicalSection) {
          canonicalSection = await ensureSection(tx, item.section);
          sectionCache.set(sectionKey, canonicalSection);
        }
        toInsert.push({
          ...item,
          ...syncWorkerScheduleFields({ shift: item.shift, scheduleCode: item.scheduleCode }),
          rotatingShiftCode: (item.rotatingShiftCode as 'A' | 'B' | 'C' | 'D' | null | undefined) ?? null,
          section: canonicalSection,
        });
      }

      const created = await createWorkersBulk(tx, toInsert);
      if (created.length > 0) {
        await appendConfigAudit(tx, {
          entityType: 'WORKER_BULK',
          entityId: `bulk-${Date.now()}`,
          action: 'IMPORT',
          newConfig: { createdCount: created.length, skippedCount: skipped.length },
          changedBy: request.user?.username ?? 'system',
          reason: `Importación masiva de trabajadores (${created.length})`,
        });
      }
      return { created, skipped };
    });

    return reply.code(201).send(result);
  });

  app.patch('/api/workers/:id', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const input = updateWorkerSchema.parse(request.body);

    const worker = await db.transaction(async tx => {
      const existing = await findWorkerById(tx, id);
      if (!existing) throw notFound('Trabajador no encontrado.');

      const patch: Record<string, unknown> = {
        ...input,
        ...syncWorkerScheduleFields({ shift: input.shift, scheduleCode: input.scheduleCode }),
      };
      if (patch.rut && typeof patch.rut === 'string') {
        const rut = formatRut(patch.rut);
        const duplicate = await findByRut(tx, rut);
        if (duplicate && duplicate.id !== id) throw conflict('Ya existe un trabajador con ese RUT.');
        patch.rut = rut;
      }
      if (patch.section && typeof patch.section === 'string') {
        patch.section = await ensureSection(tx, patch.section);
      }

      const updated = await updateWorker(tx, id, patch);
      if (!updated) throw notFound('Trabajador no encontrado.');
      await appendConfigAudit(tx, {
        entityType: 'WORKER',
        entityId: updated.id,
        sectionName: updated.section,
        action: 'UPDATE',
        previousConfig: { name: existing.name, rut: existing.rut, section: existing.section, shift: existing.shift },
        newConfig: { name: updated.name, rut: updated.rut, section: updated.section, shift: updated.shift },
        changedBy: request.user?.username ?? 'system',
      });
      return updated;
    });

    return worker;
  });

  app.post('/api/workers/:id/archive', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const worker = await setWorkerActive(db, id, false);
    if (!worker) throw notFound('Trabajador no encontrado.');
    await appendConfigAudit(db, {
      entityType: 'WORKER',
      entityId: worker.id,
      sectionName: worker.section,
      action: 'ARCHIVE',
      previousConfig: { active: true },
      newConfig: { active: false },
      changedBy: request.user?.username ?? 'system',
    });
    return worker;
  });

  app.post('/api/workers/:id/restore', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const worker = await setWorkerActive(db, id, true);
    if (!worker) throw notFound('Trabajador no encontrado.');
    await appendConfigAudit(db, {
      entityType: 'WORKER',
      entityId: worker.id,
      sectionName: worker.section,
      action: 'RESTORE',
      previousConfig: { active: false },
      newConfig: { active: true },
      changedBy: request.user?.username ?? 'system',
    });
    return worker;
  });

  app.patch('/api/workers/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const input = bulkUpdateWorkersSchema.parse(request.body);
    const updated = await db.transaction(async tx => {
      const patch: {
        section?: string;
        department?: string;
        shift?: 'Mañana' | 'Tarde' | 'Noche';
        scheduleCode?: 'MANANA' | 'TARDE' | 'NOCHE';
        rotatingShiftCode?: 'A' | 'B' | 'C' | 'D' | null;
        active?: boolean;
      } = {};
      if (input.section !== undefined) patch.section = await ensureSection(tx, input.section);
      if (input.department !== undefined) patch.department = input.department;
      Object.assign(patch, syncWorkerScheduleFields({ shift: input.shift, scheduleCode: input.scheduleCode }));
      if (input.rotatingShiftCode !== undefined) {
        patch.rotatingShiftCode = input.rotatingShiftCode as 'A' | 'B' | 'C' | 'D' | null;
      }
      if (input.active !== undefined) patch.active = input.active;
      const updatedWorkers = await bulkUpdateWorkers(tx, input.ids, patch);
      if (updatedWorkers.length > 0) {
        await appendConfigAudit(tx, {
          entityType: 'WORKER_BULK',
          entityId: `bulk-update-${Date.now()}`,
          sectionName: patch.section ?? null,
          action: 'BULK_UPDATE',
          newConfig: { affectedCount: updatedWorkers.length, workerIds: input.ids, patch },
          changedBy: request.user?.username ?? 'system',
          reason: `Edición masiva por lotes (${updatedWorkers.length} trabajadores)`,
        });
      }
      return updatedWorkers;
    });
    return { updated };
  });

  app.delete('/api/workers/:id', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const { id } = workerIdParamsSchema.parse(request.params);
    await db.transaction(async tx => {
      const deleted = await deleteWorker(tx, id);
      if (!deleted) throw notFound('Trabajador no encontrado.');
      await tx.insert(configurationAuditLogs).values({
        entityType: 'WORKER_DELETE',
        entityId: deleted.id,
        sectionName: deleted.section,
        action: 'DELETE',
        previousJson: JSON.stringify({ rut: deleted.rut, name: deleted.name, section: deleted.section }),
        reason: 'Eliminación definitiva por Administrador',
        changedBy: request.user?.username ?? 'admin',
      });
    });
    return reply.code(204).send();
  });
};
