import type { FastifyInstance } from 'fastify';
import { count, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../../db/client.js';
import { scheduleExceptions, workerAssignments } from '../../db/schema.js';
import { requireRole } from '../../plugins/auth.js';
import { conflict, notFound } from '../../plugins/errors.js';
import { countWorkersBySection } from '../workers/repository.js';
import { appendConfigAudit } from '../schedules/repository.js';
import {
  createSection, deleteSection, findSectionById, findSectionByName, listSections, updateSection,
} from './repository.js';

const hexColorRegex = /^#[0-9a-fA-F]{6}$/;
const sectionBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z.string().trim().regex(hexColorRegex, 'Color HEX inválido (ej: #0284c7)').optional(),
}).strict();
const sectionPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().trim().regex(hexColorRegex, 'Color HEX inválido (ej: #0284c7)').optional(),
}).strict().refine(d => d.name !== undefined || d.color !== undefined, {
  message: 'Debes indicar al menos nombre o color.',
});
const sectionParamsSchema = z.object({ id: z.string().uuid('Id inválido.') });

export const registerSectionRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/sections', async () => listSections(db));

  app.post('/api/sections', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { name, color } = sectionBodySchema.parse(request.body);
    if (await findSectionByName(db, name)) throw conflict('La sección ya existe.');
    const section = await createSection(db, name, color);
    await appendConfigAudit(db, {
      entityType: 'SECTION',
      entityId: section.id,
      sectionName: section.name,
      action: 'CREATE',
      newConfig: { name: section.name, color: section.color },
      changedBy: request.user?.username ?? 'system',
    });
    return reply.code(201).send(section);
  });

  app.patch('/api/sections/:id', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { id } = sectionParamsSchema.parse(request.params);
    const { name, color } = sectionPatchSchema.parse(request.body);
    const updated = await db.transaction(async tx => {
      const current = await findSectionById(tx, id);
      if (!current) throw notFound('Sección no encontrada.');
      if (name !== undefined) {
        const duplicate = await findSectionByName(tx, name);
        if (duplicate && duplicate.id !== id) throw conflict('Ya existe otra sección con ese nombre.');
      }
      const next = await updateSection(tx, id, {
        name,
        color,
        previousName: current.name,
      });
      if (next) {
        await appendConfigAudit(tx, {
          entityType: 'SECTION',
          entityId: next.id,
          sectionName: next.name,
          action: 'UPDATE',
          previousConfig: { name: current.name, color: current.color },
          newConfig: { name: next.name, color: next.color },
          changedBy: request.user?.username ?? 'system',
        });
      }
      return next;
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
      const [assignRef] = await tx
        .select({ value: count() })
        .from(workerAssignments)
        .where(sql`lower(${workerAssignments.sectionName}) = lower(${section.name})`);
      if (Number(assignRef?.value ?? 0) > 0) {
        throw conflict('No se puede eliminar: existen asignaciones de turno asociadas a esta sección.');
      }
      const [excRef] = await tx
        .select({ value: count() })
        .from(scheduleExceptions)
        .where(sql`lower(${scheduleExceptions.sectionName}) = lower(${section.name})`);
      if (Number(excRef?.value ?? 0) > 0) {
        throw conflict('No se puede eliminar: existen excepciones de calendario asociadas a esta sección.');
      }
      await deleteSection(tx, id);
      await appendConfigAudit(tx, {
        entityType: 'SECTION',
        entityId: section.id,
        sectionName: section.name,
        action: 'DELETE',
        previousConfig: { name: section.name, color: section.color },
        changedBy: request.user?.username ?? 'admin',
      });
    });
    return reply.code(204).send();
  });
};
