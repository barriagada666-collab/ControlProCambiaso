import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDb } from '../../db/client';
import { requireRole } from '../../plugins/auth';
import { conflict, notFound } from '../../plugins/errors';
import { countWorkersBySection } from '../workers/repository';
import {
  createSection, deleteSection, findSectionById, findSectionByName, listSections, updateSectionName,
} from './repository';

const sectionBodySchema = z.object({ name: z.string().trim().min(1).max(80) }).strict();
const sectionParamsSchema = z.object({ id: z.string().uuid('Id inválido.') });

export const registerSectionRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/sections', async () => listSections(db));

  app.post('/api/sections', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { name } = sectionBodySchema.parse(request.body);
    if (await findSectionByName(db, name)) throw conflict('La sección ya existe.');
    const section = await createSection(db, name);
    return reply.code(201).send(section);
  });

  app.patch('/api/sections/:id', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = sectionParamsSchema.parse(request.params);
    const { name } = sectionBodySchema.parse(request.body);
    const updated = await db.transaction(async tx => {
      const current = await findSectionById(tx, id);
      if (!current) throw notFound('Sección no encontrada.');
      const duplicate = await findSectionByName(tx, name);
      if (duplicate && duplicate.id !== id) throw conflict('Ya existe otra sección con ese nombre.');
      return updateSectionName(tx, id, name);
    });
    if (!updated) throw notFound('Sección no encontrada.');
    return updated;
  });

  app.delete('/api/sections/:id', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const { id } = sectionParamsSchema.parse(request.params);
    await db.transaction(async tx => {
      const section = await findSectionById(tx, id);
      if (!section) throw notFound('Sección no encontrada.');
      const inUse = await countWorkersBySection(tx, section.name);
      if (inUse > 0) throw conflict(`No se puede eliminar: ${inUse} trabajador(es) usan esta sección.`);
      await deleteSection(tx, id);
    });
    return reply.code(204).send();
  });
};
