import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client.js';
import { defaultCategoryForStatus, OFFICIAL_ATTENDANCE_CODES } from '../../domain/attendance.js';
import { requireRole } from '../../plugins/auth.js';
import { badRequest, conflict, notFound } from '../../plugins/errors.js';
import { appendConfigAudit } from '../schedules/repository.js';
import {
  createAttendanceType, findAttendanceTypeByCode, findAttendanceTypeById,
  findAttendanceTypeByName, listAttendanceTypes, updateAttendanceType,
} from './repository.js';
import {
  catalogIdParamsSchema, createCatalogSchema, listCatalogQuerySchema, updateCatalogSchema,
} from './schemas.js';

const deriveCode = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || `CUSTOM_${Date.now().toString(36).toUpperCase()}`;

export const registerCatalogRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/catalog', async request => {
    const query = listCatalogQuerySchema.parse(request.query);
    const activeOnly = query.active === undefined ? undefined : query.active === 'true';
    return listAttendanceTypes(db, activeOnly);
  });

  app.post('/api/catalog', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const input = createCatalogSchema.parse(request.body);
    const baseCode = input.code ?? deriveCode(input.name);
    const defaults = defaultCategoryForStatus(input.baseStatus);
    const created = await db.transaction(async tx => {
      if (await findAttendanceTypeByName(tx, input.name)) {
        throw conflict('Ya existe una novedad con ese nombre.');
      }
      let code = baseCode;
      if (await findAttendanceTypeByCode(tx, code)) {
        if (input.code) throw conflict('Ya existe una novedad con ese código.');
        code = `${baseCode.slice(0, 20)}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      }
      const row = await createAttendanceType(tx, {
        code,
        name: input.name,
        shortCode: input.shortCode.toUpperCase(),
        baseStatus: input.baseStatus,
        category: input.category ?? defaults.category,
        statisticalTreatment: input.statisticalTreatment ?? defaults.treatment,
        allowsPeriod: input.allowsPeriod,
        requiresAuthorization: input.requiresAuthorization,
        requiresSchedule: input.requiresSchedule,
        isHistorical: false,
        metadataConfig: '{}',
        color: input.color,
        requiresReason: input.requiresReason,
        requiresDocument: input.requiresDocument,
        countsAsAbsence: input.countsAsAbsence,
        active: input.active,
        isSystem: false,
        sortOrder: input.sortOrder,
      });
      await appendConfigAudit(tx, {
        entityType: 'CATALOG_TYPE',
        entityId: row.id,
        action: 'CREATE',
        newConfig: { code: row.code, name: row.name, shortCode: row.shortCode, active: row.active },
        changedBy: request.user?.username ?? 'admin',
      });
      return row;
    });
    return reply.code(201).send(created);
  });

  app.patch('/api/catalog/:id', { preHandler: requireRole('ADMIN') }, async request => {
    const { id } = catalogIdParamsSchema.parse(request.params);
    const input = updateCatalogSchema.parse(request.body);
    return db.transaction(async tx => {
      const existing = await findAttendanceTypeById(tx, id);
      if (!existing) throw notFound('Tipo de novedad no encontrado.');
      if (input.name && await findAttendanceTypeByName(tx, input.name, id)) {
        throw conflict('Ya existe otro tipo de novedad con ese nombre.');
      }
      if ((existing.code === 'PRESENT' || existing.code === 'P') && input.active === false) {
        throw badRequest('El tipo base "Presente" no puede desactivarse.');
      }
      // Los códigos oficiales del núcleo no permiten cambiar su clasificación base para preservar integridad histórica
      if ((OFFICIAL_ATTENDANCE_CODES as readonly string[]).includes(existing.code)) {
        if (
          (input.baseStatus && input.baseStatus !== existing.baseStatus) ||
          (input.countsAsAbsence !== undefined && input.countsAsAbsence !== existing.countsAsAbsence)
        ) {
          throw badRequest('Los códigos oficiales del catálogo mantienen su clasificación estadística oficial bloqueada.');
        }
      }
      const updated = await updateAttendanceType(tx, id, {
        ...input,
        ...(input.shortCode ? { shortCode: input.shortCode.toUpperCase() } : {}),
      });
      if (!updated) throw notFound('Tipo de novedad no encontrado.');
      await appendConfigAudit(tx, {
        entityType: 'CATALOG_TYPE',
        entityId: updated.id,
        action: 'UPDATE',
        previousConfig: { name: existing.name, shortCode: existing.shortCode, active: existing.active },
        newConfig: { name: updated.name, shortCode: updated.shortCode, active: updated.active },
        changedBy: request.user?.username ?? 'admin',
      });
      return updated;
    });
  });

  app.post('/api/catalog/:id/toggle', { preHandler: requireRole('ADMIN') }, async request => {
    const { id } = catalogIdParamsSchema.parse(request.params);
    return db.transaction(async tx => {
      const existing = await findAttendanceTypeById(tx, id);
      if (!existing) throw notFound('Tipo de novedad no encontrado.');
      const nextActive = !existing.active;
      if ((existing.code === 'PRESENT' || existing.code === 'P') && !nextActive) {
        throw badRequest('El tipo base "Presente" no puede desactivarse.');
      }
      const updated = await updateAttendanceType(tx, id, { active: nextActive });
      if (!updated) throw notFound('Tipo de novedad no encontrado.');
      await appendConfigAudit(tx, {
        entityType: 'CATALOG_TYPE',
        entityId: updated.id,
        action: nextActive ? 'ACTIVATE' : 'DEACTIVATE',
        previousConfig: { active: existing.active },
        newConfig: { active: updated.active },
        changedBy: request.user?.username ?? 'admin',
      });
      return updated;
    });
  });
};
