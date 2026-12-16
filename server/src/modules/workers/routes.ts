import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client';
import { formatRut } from '../../domain/rut';
import { requireRole } from '../../plugins/auth';
import { conflict, notFound } from '../../plugins/errors';
import { ensureSection } from '../sections/repository';
import {
  bulkUpdateWorkers, createWorker, createWorkersBulk, deleteWorker, findByRut, findExistingRutsIn,
  findWorkerById, listWorkers, setWorkerActive, updateWorker,
} from './repository';
import {
  bulkCreateWorkersSchema, bulkUpdateWorkersSchema, createWorkerSchema, listWorkersQuerySchema,
  updateWorkerSchema, workerIdParamsSchema,
} from './schemas';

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
    const worker = await db.transaction(async tx => {
      if (await findByRut(tx, rut)) throw conflict('Ya existe un trabajador con ese RUT.');
      const sectionName = await ensureSection(tx, input.section);
      return createWorker(tx, { ...input, rut, section: sectionName });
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
        toInsert.push({ ...item, section: canonicalSection });
      }

      const created = await createWorkersBulk(tx, toInsert);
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

      const patch = { ...input };
      if (patch.rut) {
        const rut = formatRut(patch.rut);
        const duplicate = await findByRut(tx, rut);
        if (duplicate && duplicate.id !== id) throw conflict('Ya existe un trabajador con ese RUT.');
        patch.rut = rut;
      }
      if (patch.section) {
        patch.section = await ensureSection(tx, patch.section);
      }

      const updated = await updateWorker(tx, id, patch);
      if (!updated) throw notFound('Trabajador no encontrado.');
      return updated;
    });

    return worker;
  });

  app.post('/api/workers/:id/archive', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const worker = await setWorkerActive(db, id, false);
    if (!worker) throw notFound('Trabajador no encontrado.');
    return worker;
  });

  app.post('/api/workers/:id/restore', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const worker = await setWorkerActive(db, id, true);
    if (!worker) throw notFound('Trabajador no encontrado.');
    return worker;
  });

  app.patch('/api/workers/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const input = bulkUpdateWorkersSchema.parse(request.body);
    const updated = await db.transaction(async tx => {
      const patch: { section?: string; department?: string; shift?: 'Mañana' | 'Tarde'; active?: boolean } = {};
      if (input.section !== undefined) patch.section = await ensureSection(tx, input.section);
      if (input.department !== undefined) patch.department = input.department;
      if (input.shift !== undefined) patch.shift = input.shift;
      if (input.active !== undefined) patch.active = input.active;
      return bulkUpdateWorkers(tx, input.ids, patch);
    });
    return { updated };
  });

  app.delete('/api/workers/:id', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const deleted = await deleteWorker(db, id);
    if (!deleted) throw notFound('Trabajador no encontrado.');
    return reply.code(204).send();
  });
};
