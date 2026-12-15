import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  canAccessDepartment,
  departmentScope,
  paginationMeta,
  requirePermission,
  toHttpError,
  type AuthUser,
} from '@controlpro/platform';
import {
  attendanceBulkSchema,
  attendanceCreateSchema,
  attendanceListSchema,
  attendanceSummarySchema,
  attendanceUpdateSchema,
  toAttendance,
  type AttendanceCreateInput,
} from './domain.js';
import type { WorkersDirectory } from './directory.js';
import { AttendanceRepository } from './repository.js';

const idParamsSchema = z.object({ id: z.uuid() });

export interface AttendanceDeps {
  workers: WorkersDirectory;
}

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    return toHttpError(error);
  }
};

const actorId = (user: AuthUser | null): string | null => {
  if (!user) return null;
  return z.uuid().safeParse(user.id).success ? user.id : null;
};

const assertRange = (from?: string, to?: string): void => {
  if (from && to && from > to) throw new ValidationError('El rango de fechas está invertido');
};

export const registerAttendanceRoutes = async (
  app: FastifyInstance,
  deps: AttendanceDeps,
): Promise<void> => {
  const repo = new AttendanceRepository(app.db);

  const audit = async (
    request: FastifyRequest,
    action: string,
    entityId: string | null,
    after: unknown,
    before: unknown = null,
  ): Promise<void> => {
    const actor = request.user;
    await app.audit.record({
      userId: actor && z.uuid().safeParse(actor.id).success ? actor.id : null,
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'attendance',
      action,
      entity: 'attendance_records',
      entityId,
      before,
      after,
      result: 'OK',
      correlationId: request.correlationId,
      ip: request.ip,
    });
  };

  const resolveWorker = async (workerId: string) => {
    const worker = await deps.workers.getWorker(workerId);
    if (!worker.active) throw new ValidationError('El trabajador está inactivo');
    return worker;
  };

  const inScope = (user: AuthUser | null, departmentId: string): void => {
    if (!canAccessDepartment(user, departmentId)) {
      throw new ForbiddenError('El registro está fuera de su ámbito autorizado');
    }
  };

  const recordInScope = async (request: FastifyRequest, id: string) => {
    const record = await repo.findById(id);
    if (!record) throw new NotFoundError('Asistencia', id);
    inScope(request.user, record.department_id);
    return record;
  };

  // -------------------------------------------------------------------------
  // Asistencia
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/attendance/statuses',
    {
      preHandler: requirePermission('attendance:read'),
      schema: { tags: ['asistencia'], summary: 'Estados oficiales de asistencia' },
    },
    async () => ({ data: await repo.statuses() }),
  );

  app.get(
    '/api/v1/attendance/summary',
    {
      preHandler: requirePermission('attendance:read'),
      schema: { tags: ['asistencia'], summary: 'Resumen de asistencia por trabajador' },
    },
    async (request) => {
      const query = attendanceSummarySchema.parse(request.query);
      assertRange(query.dateFrom, query.dateTo);
      if (query.departmentId && !canAccessDepartment(request.user, query.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      const data = await repo.summary({
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        workerId: query.workerId,
        departmentId: query.departmentId,
        scopeDepartmentIds: departmentScope(request.user),
      });
      return { data };
    },
  );

  app.get(
    '/api/v1/attendance',
    {
      preHandler: requirePermission('attendance:read'),
      schema: { tags: ['asistencia'], summary: 'Listar registros de asistencia' },
    },
    async (request) => {
      const query = attendanceListSchema.parse(request.query);
      assertRange(query.dateFrom, query.dateTo);
      if (query.departmentId && !canAccessDepartment(request.user, query.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      const result = await repo.list({
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        workerId: query.workerId,
        departmentId: query.departmentId,
        status: query.status,
        source: query.source,
        page: query.page,
        pageSize: query.pageSize,
        scopeDepartmentIds: departmentScope(request.user),
      });
      return { data: result.rows.map(toAttendance), pagination: paginationMeta(query, result.total) };
    },
  );

  app.get(
    '/api/v1/attendance/:id',
    {
      preHandler: requirePermission('attendance:read'),
      schema: { tags: ['asistencia'], summary: 'Obtener registro de asistencia' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      return toAttendance(await recordInScope(request, id));
    },
  );

  app.get(
    '/api/v1/attendance/:id/events',
    {
      preHandler: requirePermission('attendance:read'),
      schema: { tags: ['asistencia'], summary: 'Historial del registro' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await recordInScope(request, id);
      return { data: await repo.events(id) };
    },
  );

  app.post(
    '/api/v1/attendance',
    {
      preHandler: requirePermission('attendance:write'),
      schema: { tags: ['asistencia'], summary: 'Registrar asistencia' },
    },
    async (request, reply) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const input = attendanceCreateSchema.parse(request.body);
      const worker = await resolveWorker(input.workerId);
      inScope(actor, worker.departmentId);
      const record = await guarded(() =>
        repo.register({ ...input, departmentId: worker.departmentId }, actorId(actor)),
      );
      await audit(request, 'ATTENDANCE_CREATE', record.id, toAttendance(record));
      return reply.status(201).send(toAttendance(record));
    },
  );

  app.post(
    '/api/v1/attendance/bulk',
    {
      preHandler: requirePermission('attendance:write'),
      schema: { tags: ['asistencia'], summary: 'Registrar asistencias en lote (transaccional)' },
    },
    async (request, reply) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const input = attendanceBulkSchema.parse(request.body);
      const enriched = await prepareBulk(input.records, deps.workers, (departmentId) =>
        inScope(actor, departmentId),
      );
      const result = await guarded(() => repo.bulkRegister(enriched, actorId(actor)));
      await audit(request, 'ATTENDANCE_BULK', null, {
        inserted: result.inserted.length,
        skipped: result.skipped.length,
      });
      return reply.send({
        inserted: result.inserted.map(toAttendance),
        skipped: result.skipped,
      });
    },
  );

  app.put(
    '/api/v1/attendance/:id',
    {
      preHandler: requirePermission('attendance:write'),
      schema: { tags: ['asistencia'], summary: 'Corregir asistencia' },
    },
    async (request) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      const before = await recordInScope(request, id);
      const input = attendanceUpdateSchema.parse(request.body);
      const record = await guarded(() => repo.update(id, input, actorId(actor)));
      await audit(request, 'ATTENDANCE_UPDATE', id, toAttendance(record), toAttendance(before));
      return toAttendance(record);
    },
  );

  // -------------------------------------------------------------------------
  // API interna (solo entre microservicios, token interno)
  // -------------------------------------------------------------------------
  app.get('/internal/attendance/records', async (request) => {
    const query = attendanceListSchema.parse(request.query);
    assertRange(query.dateFrom, query.dateTo);
    const result = await repo.list({
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      workerId: query.workerId,
      departmentId: query.departmentId,
      status: query.status,
      source: query.source,
      page: query.page,
      pageSize: query.pageSize,
    });
    return { data: result.rows.map(toAttendance), pagination: paginationMeta(query, result.total) };
  });

  app.get('/internal/attendance/summary', async (request) => {
    const query = attendanceSummarySchema.parse(request.query);
    assertRange(query.dateFrom, query.dateTo);
    const data = await repo.summary({
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      workerId: query.workerId,
      departmentId: query.departmentId,
    });
    return { data };
  });

  app.post('/internal/attendance/bulk', async (request, reply) => {
    const input = attendanceBulkSchema.parse(request.body);
    const enriched = await prepareBulk(input.records, deps.workers, () => undefined);
    const result = await guarded(() =>
      repo.bulkRegister(enriched, actorId(request.user)),
    );
    return reply.send({ inserted: result.inserted.map(toAttendance), skipped: result.skipped });
  });
};

/** Valida cada trabajador contra Workers (dueño del dato) antes de escribir asistencia. */
const prepareBulk = async (
  records: AttendanceCreateInput[],
  workers: WorkersDirectory,
  check: (departmentId: string) => void,
): Promise<Array<AttendanceCreateInput & { departmentId: string }>> => {
  const cache = new Map<string, { departmentId: string; active: boolean }>();
  const enriched: Array<AttendanceCreateInput & { departmentId: string }> = [];
  for (const record of records) {
    let worker = cache.get(record.workerId);
    if (!worker) {
      const info = await workers.getWorker(record.workerId);
      worker = { departmentId: info.departmentId, active: info.active };
      cache.set(record.workerId, worker);
    }
    if (!worker.active) throw new ValidationError('El trabajador está inactivo');
    check(worker.departmentId);
    enriched.push({ ...record, departmentId: worker.departmentId });
  }
  return enriched;
};
