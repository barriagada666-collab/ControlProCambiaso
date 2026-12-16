import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client';
import { todayKey } from '../../domain/dates';
import { requireRole } from '../../plugins/auth';
import { badRequest, notFound } from '../../plugins/errors';
import { findWorkerById, findWorkerIdsIn } from '../workers/repository';
import {
  deleteAttendance, deleteAttendanceBulk, getAttendanceSummary, listAttendance,
  listAttendanceHistory, upsertAttendance, upsertAttendanceBulk,
} from './repository';
import {
  attendanceParamsSchema, attendanceSummaryQuerySchema, bulkDeleteAttendanceSchema,
  bulkUpsertAttendanceSchema, listAttendanceQuerySchema, listHistoryQuerySchema,
  upsertAttendanceSchema,
} from './schemas';

export const registerAttendanceRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/attendance', async request => {
    const query = listAttendanceQuerySchema.parse(request.query);
    return listAttendance(db, query);
  });

  app.get('/api/attendance/history', async request => {
    const query = listHistoryQuerySchema.parse(request.query);
    return listAttendanceHistory(db, query);
  });

  app.get('/api/attendance/summary', async request => {
    const { date } = attendanceSummaryQuerySchema.parse(request.query);
    return getAttendanceSummary(db, date ?? todayKey());
  });

  app.put('/api/attendance/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { records, source } = bulkUpsertAttendanceSchema.parse(request.body);
    const updatedBy = request.user?.username;
    try {
      const saved = await db.transaction(async tx => {
        const uniqueIds = [...new Set(records.map(r => r.workerId))];
        const existingIds = await findWorkerIdsIn(tx, uniqueIds);
        const missing = uniqueIds.filter(id => !existingIds.has(id));
        if (missing.length > 0) {
          throw notFound(`Trabajador(es) no encontrado(s): ${missing.slice(0, 5).join(', ')}`);
        }
        return upsertAttendanceBulk(
          tx,
          records.map(record => ({ ...record, updatedBy, source: source ?? 'BULK' }))
        );
      });
      return { applied: saved.length, records: saved };
    } catch (error) {
      if (error instanceof Error && error.message.includes('Código de novedad desconocido')) {
        throw badRequest(error.message);
      }
      throw error;
    }
  });

  app.put('/api/attendance/:workerId/:dateKey', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { workerId, dateKey } = attendanceParamsSchema.parse(request.params);
    const body = upsertAttendanceSchema.parse(request.body);
    try {
      return await db.transaction(async tx => {
        const worker = await findWorkerById(tx, workerId);
        if (!worker) throw notFound('Trabajador no encontrado.');
        return upsertAttendance(tx, {
          workerId,
          dateKey,
          status: body.status,
          typeCode: body.typeCode,
          section: body.section,
          reason: body.reason,
          comment: body.comment,
          documentRef: body.documentRef,
          updatedBy: request.user?.username,
          source: body.source ?? 'MANUAL',
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('Código de novedad desconocido')) {
        throw badRequest(error.message);
      }
      throw error;
    }
  });

  app.delete('/api/attendance/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { items } = bulkDeleteAttendanceSchema.parse(request.body);
    const deleted = await db.transaction(tx => deleteAttendanceBulk(tx, items, request.user?.username, 'BULK'));
    return { deleted };
  });

  app.delete('/api/attendance/:workerId/:dateKey', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { workerId, dateKey } = attendanceParamsSchema.parse(request.params);
    const deleted = await db.transaction(tx => deleteAttendance(tx, workerId, dateKey, request.user?.username, 'MANUAL'));
    if (!deleted) throw notFound('Registro de asistencia no encontrado.');
    return reply.code(204).send();
  });
};
