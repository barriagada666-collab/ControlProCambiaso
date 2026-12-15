import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
  canAccessDepartment,
  departmentScope,
  requirePermission,
  toHttpError,
  type AuthUser,
} from '@controlpro/platform';
import { RemoteServiceError } from '@controlpro/platform';
import {
  dashboardQuerySchema,
  exportQuerySchema,
  idParamsSchema,
  reportCreateSchema,
  reportListSchema,
  toReportRun,
  type ReportRun,
} from './domain.js';
import { generateReport, toCsv, type RangeParams, type ReportSources } from './generator.js';
import { ReportRepository } from './repository.js';

export interface ReportsDeps {
  sources: ReportSources;
}

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof RemoteServiceError) {
      throw new ServiceUnavailableError('datos de origen', error);
    }
    return toHttpError(error);
  }
};

const actorId = (user: AuthUser | null): string | null =>
  user && /^[0-9a-f-]{36}$/i.test(user.id) ? user.id : null;

const requestedDepartments = (
  user: AuthUser | null,
  requested?: string,
): string[] | undefined => {
  if (requested) {
    if (!canAccessDepartment(user, requested)) {
      throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
    }
    return [requested];
  }
  return departmentScope(user) ?? undefined;
};

const assertRunAccess = (request: FastifyRequest, run: ReportRun): void => {
  const user = request.user;
  if (user?.role === 'ADMIN') return;
  if (!run.requestedBy || run.requestedBy !== user?.id) {
    throw new ForbiddenError('Solo puede consultar sus propios informes');
  }
};

export const registerReportsRoutes = async (
  app: FastifyInstance,
  deps: ReportsDeps,
): Promise<void> => {
  const repo = new ReportRepository(app.db);

  const audit = async (
    request: FastifyRequest,
    action: string,
    entity: string,
    entityId: string | null,
    after: unknown,
    result: 'OK' | 'ERROR' = 'OK',
    reason: string | null = null,
  ): Promise<void> => {
    const actor = request.user;
    await app.audit.record({
      userId: actorId(actor),
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'reports',
      action,
      entity,
      entityId,
      after,
      result,
      reason,
      correlationId: request.correlationId,
      ip: request.ip,
    });
  };

  const buildParams = (
    request: FastifyRequest,
    input: { dateFrom?: string; dateTo?: string; departmentId?: string; workerId?: string },
  ): RangeParams => {
    const departmentIds = requestedDepartments(request.user, input.departmentId);
    return {
      dateFrom: input.dateFrom ?? '',
      dateTo: input.dateTo ?? '',
      departmentId: input.departmentId,
      departmentIds,
      workerId: input.workerId,
    };
  };

  // -------------------------------------------------------------------------
  // Catálogo y tablero
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/reports/catalog',
    {
      preHandler: requirePermission('reports:read'),
      schema: { tags: ['informes'], summary: 'Catálogo de informes disponibles' },
    },
    async () => ({ data: await repo.templates() }),
  );

  app.get(
    '/api/v1/reports/dashboard',
    {
      preHandler: requirePermission('reports:read'),
      schema: { tags: ['informes'], summary: 'Tablero consolidado en línea' },
    },
    async (request) => {
      const query = dashboardQuerySchema.parse(request.query);
      if (query.dateFrom > query.dateTo) {
        throw new ValidationError('El rango de fechas está invertido');
      }
      const params = buildParams(request, query);
      const { result } = await guarded(() =>
        generateReport('DASHBOARD_PERIOD', params, deps.sources, {
          user: request.user ?? undefined,
          correlationId: request.correlationId,
        }),
      );
      return { data: result };
    },
  );

  // -------------------------------------------------------------------------
  // Ejecuciones de informes
  // -------------------------------------------------------------------------
  app.post(
    '/api/v1/reports/runs',
    {
      preHandler: requirePermission('reports:export'),
      schema: { tags: ['informes'], summary: 'Generar y almacenar un informe' },
    },
    async (request, reply) => {
      const input = reportCreateSchema.parse(request.body);
      const params = buildParams(request, input);
      const user = request.user;
      const runId = await guarded(() =>
        repo.createRun({
          ...input,
          departmentIds: params.departmentIds ?? [],
          requestedBy: actorId(user),
          username: user?.username ?? 'sistema',
          role: user?.role ?? 'SERVICE',
          correlationId: request.correlationId,
        }),
      );

      try {
        const { rowCount, result } = await generateReport(input.template, params, deps.sources, {
          user: user ?? undefined,
          correlationId: request.correlationId,
        });
        await repo.completeRun(runId, rowCount, result);
        const run = await repo.findRun(runId);
        await audit(request, 'REPORT_RUN', 'report_runs', runId, {
          template: input.template,
          rowCount,
        });
        return reply.status(201).send({ data: run ? toReportRun(run) : null });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Error desconocido';
        await repo.failRun(runId, message);
        await audit(request, 'REPORT_RUN', 'report_runs', runId, { template: input.template }, 'ERROR', message);
        if (error instanceof RemoteServiceError) {
          throw new ServiceUnavailableError('datos de origen', error);
        }
        throw error;
      }
    },
  );

  app.get(
    '/api/v1/reports/runs',
    {
      preHandler: requirePermission('reports:read'),
      schema: { tags: ['informes'], summary: 'Historial de informes generados' },
    },
    async (request) => {
      const query = reportListSchema.parse(request.query);
      const ownOnly =
        request.user?.role === 'ADMIN'
          ? null
          : (actorId(request.user) ?? '00000000-0000-0000-0000-000000000000');
      const { rows, total } = await repo.listRuns(query, ownOnly);
      return {
        data: rows.map(toReportRun),
        pagination: { page: query.page, pageSize: query.pageSize, total },
      };
    },
  );

  app.get(
    '/api/v1/reports/runs/:id',
    {
      preHandler: requirePermission('reports:read'),
      schema: { tags: ['informes'], summary: 'Detalle de un informe generado' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      const row = await repo.findRun(id);
      if (!row) throw new NotFoundError('Informe', id);
      const run = toReportRun(row);
      assertRunAccess(request, run);
      return { data: run };
    },
  );

  app.get(
    '/api/v1/reports/runs/:id/export',
    {
      preHandler: requirePermission('reports:read'),
      schema: { tags: ['informes'], summary: 'Exportar un informe en JSON o CSV' },
    },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const { format } = exportQuerySchema.parse(request.query);
      const row = await repo.findRun(id);
      if (!row) throw new NotFoundError('Informe', id);
      const run = toReportRun(row);
      assertRunAccess(request, run);
      if (run.status !== 'COMPLETED' || !run.result) {
        throw new ValidationError('El informe aún no está disponible para exportación');
      }
      const filename = `informe-${run.template.toLowerCase()}-${id.slice(0, 8)}`;
      if (format === 'CSV') {
        return reply
          .header('content-type', 'text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="${filename}.csv"`)
          .send(toCsv(run.result));
      }
      return reply
        .header('content-disposition', `attachment; filename="${filename}.json"`)
        .send(run.result);
    },
  );

  // -------------------------------------------------------------------------
  // Internos (solo API Gateway / servicios con token interno)
  // -------------------------------------------------------------------------
  app.get('/internal/reports/summary', async (request) => {
    const query = dashboardQuerySchema.parse(request.query);
    const [summary, usage, failures] = await Promise.all([
      repo.summary(query.dateFrom, query.dateTo),
      repo.templateUsage(),
      repo.recentFailures(),
    ]);
    return { data: { summary, usage, failures } };
  });
};
