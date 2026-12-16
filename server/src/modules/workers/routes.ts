import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client';
import { formatRut } from '../../domain/rut';
import { requireRole } from '../../plugins/auth';
import { conflict, notFound } from '../../plugins/errors';
import { ensureSection } from '../sections/repository';
import {
  createWorker, findByRut, findWorkerById, listWorkers, setWorkerActive, updateWorker,
} from './repository';
import { createWorkerSchema, listWorkersQuerySchema, updateWorkerSchema, workerIdParamsSchema } from './schemas';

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
    if (await findByRut(db, rut)) throw conflict('Ya existe un trabajador con ese RUT.');
    await ensureSection(db, input.section);
    const worker = await createWorker(db, { ...input, rut });
    return reply.code(201).send(worker);
  });

  app.patch('/api/workers/:id', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = workerIdParamsSchema.parse(request.params);
    const input = updateWorkerSchema.parse(request.body);
    const existing = await findWorkerById(db, id);
    if (!existing) throw notFound('Trabajador no encontrado.');

    if (input.rut) {
      const rut = formatRut(input.rut);
      const duplicate = await findByRut(db, rut);
      if (duplicate && duplicate.id !== id) throw conflict('Ya existe un trabajador con ese RUT.');
      input.rut = rut;
    }
    if (input.section) await ensureSection(db, input.section);

    const worker = await updateWorker(db, id, input);
    if (!worker) throw notFound('Trabajador no encontrado.');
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
};
