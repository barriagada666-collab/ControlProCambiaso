import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  paginationMeta,
  requirePermission,
  type AuthUser,
} from '@controlpro/platform';
import {
  auditEventSchema,
  auditQuerySchema,
  auditStatsQuerySchema,
  correlationParamsSchema,
  exportQuerySchema,
  type AuditEventRow,
} from './domain.js';
import { AuditRepository } from './repository.js';

const idParamsSchema = z.object({ id: z.uuid() });

const actorId = (user: AuthUser | null): string | null => {
  if (!user) return null;
  return z.uuid().safeParse(user.id).success ? user.id : null;
};

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toCsv = (rows: AuditEventRow[]): string => {
  const header = [
    'occurredAt',
    'service',
    'module',
    'action',
    'entity',
    'entityId',
    'userId',
    'username',
    'role',
    'result',
    'reason',
    'correlationId',
  ];
  const lines = rows.map((row) =>
    [
      row.occurredAt,
      row.service,
      row.module,
      row.action,
      row.entity,
      row.entityId,
      row.userId,
      row.username,
      row.role,
      row.result,
      row.reason,
      row.correlationId,
    ]
      .map(csvCell)
      .join(','),
  );
  return [header.join(','), ...lines].join('\n');
};

export const registerAuditRoutes = async (app: FastifyInstance): Promise<void> => {
  const repo = new AuditRepository(app.db);

  const auditRead = async (
    request: FastifyRequest,
    action: string,
    after: unknown,
  ): Promise<void> => {
    const actor = request.user;
    await app.audit.record({
      userId: actorId(actor),
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'audit',
      action,
      entity: 'audit_events',
      entityId: null,
      after,
      result: 'OK',
      correlationId: request.correlationId,
      ip: request.ip,
    });
  };

  // -------------------------------------------------------------------------
  // Ingesta interna
  // -------------------------------------------------------------------------
  app.post(
    '/internal/audit',
    { schema: { tags: ['interno'], summary: 'Registrar evento de auditoría' } },
    async (request, reply) => {
      const input = auditEventSchema.parse(request.body);
      const event = await repo.record(input);
      return reply.status(201).send({ id: event.id, occurredAt: event.occurredAt });
    },
  );

  // -------------------------------------------------------------------------
  // Consulta y trazabilidad
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/audit/events',
    {
      preHandler: requirePermission('audit:read'),
      schema: { tags: ['auditoría'], summary: 'Listar eventos de auditoría con filtros' },
    },
    async (request) => {
      const query = auditQuerySchema.parse(request.query);
      const { rows, total } = await repo.list(query);
      return { data: rows, pagination: paginationMeta(query, total) };
    },
  );

  app.get(
    '/api/v1/audit/events/:id',
    {
      preHandler: requirePermission('audit:read'),
      schema: { tags: ['auditoría'], summary: 'Detalle de un evento' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      const event = await repo.find(id);
      if (!event) throw new NotFoundError('Evento de auditoría', id);
      return { data: event };
    },
  );

  app.get(
    '/api/v1/audit/trace/:correlationId',
    {
      preHandler: requirePermission('audit:read'),
      schema: { tags: ['auditoría'], summary: 'Traza completa por identificador de correlación' },
    },
    async (request) => {
      const { correlationId } = correlationParamsSchema.parse(request.params);
      return { correlationId, data: await repo.trace(correlationId) };
    },
  );

  app.get(
    '/api/v1/audit/stats',
    {
      preHandler: requirePermission('audit:read'),
      schema: { tags: ['auditoría'], summary: 'Resumen agregado por servicio y módulo' },
    },
    async (request) => {
      const query = auditStatsQuerySchema.parse(request.query);
      return { data: await repo.stats(query.dateFrom, query.dateTo) };
    },
  );

  app.get(
    '/api/v1/audit/export',
    {
      preHandler: requirePermission('audit:read'),
      schema: { tags: ['auditoría'], summary: 'Exportar eventos filtrados (CSV o JSON)' },
    },
    async (request, reply) => {
      const query = exportQuerySchema.parse(request.query);
      const rows = await repo.export(query);
      await auditRead(request, 'AUDIT_EXPORT', {
        format: query.format,
        rows: rows.length,
        service: query.service ?? null,
        dateFrom: query.dateFrom ?? null,
        dateTo: query.dateTo ?? null,
      });
      if (query.format === 'JSON') return reply.send({ data: rows });
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="auditoria.csv"')
        .send(toCsv(rows));
    },
  );
};
