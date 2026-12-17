import type { FastifyInstance } from 'fastify';
import type { AppDb } from '../../db/client.js';
import { todayKey } from '../../domain/dates.js';
import { requireRole } from '../../plugins/auth.js';
import { badRequest, notFound } from '../../plugins/errors.js';
import { findWorkerById, findWorkerIdsIn } from '../workers/repository.js';
import {
  deleteAttendance, deleteAttendanceBulk, getAttendanceSummary, listAttendance,
  listAttendanceHistory, upsertAttendance, upsertAttendanceBulk,
} from './repository.js';
import {
  attendanceParamsSchema, attendanceSummaryQuerySchema, bulkDeleteAttendanceSchema,
  bulkUpsertAttendanceSchema, listAttendanceQuerySchema, listHistoryQuerySchema,
  upsertAttendanceSchema,
} from './schemas.js';

export const registerAttendanceRoutes = (app: FastifyInstance, db: AppDb): void => {
  const isMedicalConfidentialRow = (r: { typeCode?: string | null; status?: string | null; isConfidentialMedical?: boolean }): boolean =>
    Boolean(r.isConfidentialMedical) || r.typeCode === 'LIC' || r.typeCode === 'LICENSE' || r.status === 'LICENSE';

  const redactForRole = <T extends { typeCode?: string | null; status?: string | null; isConfidentialMedical?: boolean; reason?: string | null; comment?: string | null; documentRef?: string | null }>(
    row: T,
    role?: string
  ): T => {
    if (role === 'ADMIN' || role === 'SUPERVISOR') return row;
    if (isMedicalConfidentialRow(row)) {
      return {
        ...row,
        reason: row.reason ? '[Confidencial médico]' : row.reason,
        comment: row.comment ? '[Información médica restringida]' : row.comment,
        documentRef: row.documentRef ? '[Documento médico restringido]' : row.documentRef,
      };
    }
    return row;
  };

  app.get('/api/attendance', async request => {
    const query = listAttendanceQuerySchema.parse(request.query);
    const rows = await listAttendance(db, query);
    return rows.map(r => redactForRole(r, request.user?.role));
  });

  app.get('/api/attendance/history', async request => {
    const query = listHistoryQuerySchema.parse(request.query);
    const rows = await listAttendanceHistory(db, query);
    if (request.user?.role === 'ADMIN' || request.user?.role === 'SUPERVISOR') return rows;
    return rows.map(r =>
      r.newTypeCode === 'LIC' ||
      r.newTypeCode === 'LICENSE' ||
      r.previousTypeCode === 'LIC' ||
      r.previousTypeCode === 'LICENSE' ||
      r.newStatus === 'LICENSE' ||
      r.previousStatus === 'LICENSE'
        ? {
            ...r,
            newReason: r.newReason ? '[Confidencial médico]' : null,
            newComment: r.newComment ? '[Información médica restringida]' : null,
            newDocumentRef: r.newDocumentRef ? '[Documento médico restringido]' : null,
            previousComment: r.previousComment ? '[Información médica restringida]' : null,
          }
        : r
    );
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
          scheduleCode: body.scheduleCode,
          rotatingShiftCode: body.rotatingShiftCode ?? undefined,
          periodEndDate: body.periodEndDate,
          scheduledStartTime: body.scheduledStartTime,
          scheduledEndTime: body.scheduledEndTime,
          scheduledHours: body.scheduledHours,
          workedHours: body.workedHours,
          actualStartTime: body.actualStartTime,
          actualEndTime: body.actualEndTime,
          lateMinutes: body.lateMinutes,
          earlyExitMinutes: body.earlyExitMinutes,
          exitMode: body.exitMode,
          crossesMidnight: body.crossesMidnight,
          authorizedException: body.authorizedException,
          authorizedBy: body.authorizedBy,
          notifiedBy: body.notifiedBy,
          notifiedAt: body.notifiedAt,
          compensatoryData: body.compensatoryData as Record<string, unknown> | undefined,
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
