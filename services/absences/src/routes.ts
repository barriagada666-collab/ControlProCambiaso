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
  absenceCancelSchema,
  absenceCreateSchema,
  absenceDocumentSchema,
  absenceListSchema,
  absenceReviewSchema,
  absenceSummarySchema,
  toAbsence,
} from './domain.js';
import type { WorkersDirectory } from './directory.js';
import { AbsenceRepository } from './repository.js';

const idParamsSchema = z.object({ id: z.uuid() });

export interface AbsenceDeps {
  workers: WorkersDirectory;
}

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    return toHttpError(error);
  }
};

const actorOf = (user: AuthUser | null): { id: string | null; name: string } => ({
  id: user && z.uuid().safeParse(user.id).success ? user.id : null,
  name: user?.username ?? 'sistema',
});

const assertRange = (from?: string, to?: string): void => {
  if (from && to && from > to) throw new ValidationError('El rango de fechas está invertido');
};

export const registerAbsenceRoutes = async (
  app: FastifyInstance,
  deps: AbsenceDeps,
): Promise<void> => {
  const repo = new AbsenceRepository(app.db);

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
      module: 'absences',
      action,
      entity: 'absence_requests',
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

  const absenceInScope = async (request: FastifyRequest, id: string) => {
    const row = await repo.findById(id);
    if (!row) throw new NotFoundError('Ausencia', id);
    inScope(request.user, row.department_id);
    return row;
  };

  // -------------------------------------------------------------------------
  // Consultas
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/absences/types',
    {
      preHandler: requirePermission('absences:read'),
      schema: { tags: ['ausencias'], summary: 'Tipos de ausencia' },
    },
    async () => ({ data: await repo.types() }),
  );

  app.get(
    '/api/v1/absences/summary',
    {
      preHandler: requirePermission('absences:read'),
      schema: { tags: ['ausencias'], summary: 'Resumen de ausencias aprobadas' },
    },
    async (request) => {
      const query = absenceSummarySchema.parse(request.query);
      assertRange(query.dateFrom, query.dateTo);
      if (query.departmentId && !canAccessDepartment(request.user, query.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      return {
        data: await repo.summary({
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
          departmentId: query.departmentId,
          scopeDepartmentIds: departmentScope(request.user),
        }),
      };
    },
  );

  app.get(
    '/api/v1/absences',
    {
      preHandler: requirePermission('absences:read'),
      schema: { tags: ['ausencias'], summary: 'Listar ausencias' },
    },
    async (request) => {
      const query = absenceListSchema.parse(request.query);
      assertRange(query.dateFrom, query.dateTo);
      if (query.departmentId && !canAccessDepartment(request.user, query.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      const result = await repo.list({
        ...query,
        scopeDepartmentIds: departmentScope(request.user),
      });
      return { data: result.rows.map(toAbsence), pagination: paginationMeta(query, result.total) };
    },
  );

  app.get(
    '/api/v1/absences/:id',
    {
      preHandler: requirePermission('absences:read'),
      schema: { tags: ['ausencias'], summary: 'Obtener ausencia' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      return toAbsence(await absenceInScope(request, id));
    },
  );

  app.get(
    '/api/v1/absences/:id/events',
    {
      preHandler: requirePermission('absences:read'),
      schema: { tags: ['ausencias'], summary: 'Historial de la ausencia' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await absenceInScope(request, id);
      return { data: await repo.events(id) };
    },
  );

  app.get(
    '/api/v1/absences/:id/documents',
    {
      preHandler: requirePermission('absences:read'),
      schema: { tags: ['ausencias'], summary: 'Documentos adjuntos (metadatos)' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await absenceInScope(request, id);
      return { data: await repo.documents(id) };
    },
  );

  // -------------------------------------------------------------------------
  // Escrituras
  // -------------------------------------------------------------------------
  app.post(
    '/api/v1/absences',
    {
      preHandler: requirePermission('absences:write'),
      schema: { tags: ['ausencias'], summary: 'Solicitar ausencia' },
    },
    async (request, reply) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const input = absenceCreateSchema.parse(request.body);
      const worker = await resolveWorker(input.workerId);
      inScope(actor, worker.departmentId);
      const absence = await guarded(() =>
        repo.create({ ...input, departmentId: worker.departmentId }, actorOf(actor)),
      );
      await audit(request, 'ABSENCE_CREATE', absence.id, toAbsence(absence));
      return reply.status(201).send(toAbsence(absence));
    },
  );

  app.post(
    '/api/v1/absences/:id/documents',
    {
      preHandler: requirePermission('absences:write'),
      schema: { tags: ['ausencias'], summary: 'Adjuntar documento (metadatos)' },
    },
    async (request, reply) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      await absenceInScope(request, id);
      const input = absenceDocumentSchema.parse(request.body);
      const document = await guarded(() => repo.addDocument(id, input, actorOf(actor).id));
      await audit(request, 'ABSENCE_DOCUMENT', id, document);
      return reply.status(201).send(document);
    },
  );

  app.post(
    '/api/v1/absences/:id/review',
    {
      preHandler: requirePermission('absences:approve'),
      schema: { tags: ['ausencias'], summary: 'Aprobar o rechazar ausencia' },
    },
    async (request) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      const before = await absenceInScope(request, id);
      const input = absenceReviewSchema.parse(request.body);
      const absence =
        before.type_code === 'Vac' && input.decision === 'APPROVED'
          ? await guarded(() => repo.approveVacation(id, actorOf(actor), input.comment ?? null))
          : await guarded(() => repo.review(id, input, actorOf(actor)));
      await audit(request, 'ABSENCE_REVIEW', id, toAbsence(absence), toAbsence(before));
      return toAbsence(absence);
    },
  );

  app.post(
    '/api/v1/absences/:id/cancel',
    {
      preHandler: requirePermission('absences:write'),
      schema: { tags: ['ausencias'], summary: 'Anular ausencia' },
    },
    async (request) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      const before = await absenceInScope(request, id);
      const { reason } = absenceCancelSchema.parse(request.body);
      const absence = await guarded(() => repo.cancel(id, actorOf(actor).id, reason));
      await audit(request, 'ABSENCE_CANCEL', id, toAbsence(absence), toAbsence(before));
      return toAbsence(absence);
    },
  );

  // -------------------------------------------------------------------------
  // API interna (token interno; usada por importador y reportes)
  // -------------------------------------------------------------------------
  app.get('/internal/absences/records', async (request) => {
    const query = absenceListSchema.parse(request.query);
    assertRange(query.dateFrom, query.dateTo);
    const result = await repo.list(query);
    return { data: result.rows.map(toAbsence), pagination: paginationMeta(query, result.total) };
  });

  app.get('/internal/absences/summary', async (request) => {
    const query = absenceSummarySchema.parse(request.query);
    assertRange(query.dateFrom, query.dateTo);
    return {
      data: await repo.summary({
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        departmentId: query.departmentId,
      }),
    };
  });

  app.post('/internal/absences', async (request, reply) => {
    const input = absenceCreateSchema.parse(request.body);
    const worker = await resolveWorker(input.workerId);
    const absence = await guarded(() =>
      repo.create({ ...input, departmentId: worker.departmentId }, actorOf(request.user)),
    );
    return reply.status(201).send(toAbsence(absence));
  });
};
