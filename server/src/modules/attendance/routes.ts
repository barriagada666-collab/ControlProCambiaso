import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client';
import { todayKey } from '../../domain/dates';
import { requireRole } from '../../plugins/auth';
import { notFound } from '../../plugins/errors';
import { findWorkerById, findWorkerIdsIn } from '../workers/repository';
import {
  deleteAttendance, deleteAttendanceBulk, getAttendanceSummary, listAttendance, upsertAttendance, upsertAttendanceBulk,
} from './repository';
import {
  attendanceParamsSchema, attendanceSummaryQuerySchema, bulkDeleteAttendanceSchema, bulkUpsertAttendanceSchema,
  listAttendanceQuerySchema, upsertAttendanceSchema,
} from './schemas';

export const registerAttendanceRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/attendance', async request => {
    const query = listAttendanceQuerySchema.parse(request.query);
    return listAttendance(db, query);
  });

  app.get('/api/attendance/summary', async request => {
    const { date } = attendanceSummaryQuerySchema.parse(request.query);
    return getAttendanceSummary(db, date ?? todayKey());
  });

  app.put('/api/attendance/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { records } = bulkUpsertAttendanceSchema.parse(request.body);
    const updatedBy = request.user?.username;
    const saved = await db.transaction(async tx => {
      const uniqueIds = [...new Set(records.map(r => r.workerId))];
      const existingIds = await findWorkerIdsIn(tx, uniqueIds);
      const missing = uniqueIds.filter(id => !existingIds.has(id));
      if (missing.length > 0) {
        throw notFound(`Trabajador(es) no encontrado(s): ${missing.slice(0, 5).join(', ')}`);
      }
      return upsertAttendanceBulk(
        tx,
        records.map(record => ({ ...record, updatedBy }))
      );
    });
    return { applied: saved.length, records: saved };
  });

  app.put('/api/attendance/:workerId/:dateKey', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { workerId, dateKey } = attendanceParamsSchema.parse(request.params);
    const body = upsertAttendanceSchema.parse(request.body);
    const worker = await findWorkerById(db, workerId);
    if (!worker) throw notFound('Trabajador no encontrado.');
    return upsertAttendance(db, {
      workerId,
      dateKey,
      status: body.status,
      comment: body.comment,
      updatedBy: request.user?.username,
    });
  });

  app.delete('/api/attendance/bulk', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { items } = bulkDeleteAttendanceSchema.parse(request.body);
    const deleted = await db.transaction(tx => deleteAttendanceBulk(tx, items));
    return { deleted };
  });

  app.delete('/api/attendance/:workerId/:dateKey', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { workerId, dateKey } = attendanceParamsSchema.parse(request.params);
    const deleted = await deleteAttendance(db, workerId, dateKey);
    if (!deleted) throw notFound('Registro de asistencia no encontrado.');
    return reply.code(204).send();
  });
};
