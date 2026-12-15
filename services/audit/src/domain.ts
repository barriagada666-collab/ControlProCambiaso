import { z } from 'zod';
import { paginationSchema } from '@controlpro/platform';

export const auditResultSchema = z.enum(['OK', 'ERROR']);

export const auditEventSchema = z.object({
  userId: z.string().nullish(),
  username: z.string().trim().min(1).max(120).default('sistema'),
  role: z.string().trim().min(1).max(40).default('SERVICE'),
  module: z.string().trim().min(1).max(60),
  action: z.string().trim().min(1).max(80),
  entity: z.string().trim().min(1).max(80),
  entityId: z.string().trim().max(120).nullish(),
  result: auditResultSchema.default('OK'),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  reason: z.string().trim().max(500).nullish(),
  ip: z.string().trim().max(60).nullish(),
  correlationId: z.string().trim().max(128).nullish(),
  service: z.string().trim().min(1).max(40).default('unknown'),
});

export type AuditEventInput = z.infer<typeof auditEventSchema>;

const dateOnly = z.iso.date();

export const auditQuerySchema = paginationSchema.extend({
  service: z.string().trim().max(40).optional(),
  module: z.string().trim().max(60).optional(),
  action: z.string().trim().max(80).optional(),
  entity: z.string().trim().max(80).optional(),
  entityId: z.string().trim().max(120).optional(),
  userId: z.uuid().optional(),
  username: z.string().trim().max(120).optional(),
  result: auditResultSchema.optional(),
  correlationId: z.string().trim().max(128).optional(),
  dateFrom: dateOnly.optional(),
  dateTo: dateOnly.optional(),
  q: z.string().trim().max(120).optional(),
});

export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditStatsQuerySchema = z
  .object({
    dateFrom: dateOnly,
    dateTo: dateOnly,
  })
  .refine((value) => value.dateFrom <= value.dateTo, {
    message: 'El rango de fechas está invertido',
    path: ['dateTo'],
  });

export const correlationParamsSchema = z.object({
  correlationId: z.string().trim().min(1).max(128),
});

export const exportQuerySchema = auditQuerySchema
  .pick({ service: true, module: true, result: true, dateFrom: true, dateTo: true })
  .extend({ format: z.enum(['CSV', 'JSON']).default('CSV') });

export interface AuditEventRow {
  id: string;
  occurredAt: string;
  service: string;
  module: string;
  action: string;
  entity: string;
  entityId: string | null;
  userId: string | null;
  username: string;
  role: string;
  result: 'OK' | 'ERROR';
  reason: string | null;
  ip: string | null;
  correlationId: string | null;
  before: unknown;
  after: unknown;
}

type Row = Record<string, unknown>;

const iso = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();

export const toAuditEvent = (row: Row): AuditEventRow => ({
  id: String(row.id),
  occurredAt: iso(row.occurred_at ?? row.occurredAt),
  service: String(row.service),
  module: String(row.module),
  action: String(row.action),
  entity: String(row.entity),
  entityId: row.entity_id === null || row.entity_id === undefined ? null : String(row.entity_id),
  userId: row.user_id === null || row.user_id === undefined ? null : String(row.user_id),
  username: String(row.username),
  role: String(row.role),
  result: row.result === 'ERROR' ? 'ERROR' : 'OK',
  reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
  ip: row.ip === null || row.ip === undefined ? null : String(row.ip),
  correlationId:
    row.correlation_id === null || row.correlation_id === undefined
      ? null
      : String(row.correlation_id),
  before: row.before_data ?? null,
  after: row.after_data ?? null,
});
