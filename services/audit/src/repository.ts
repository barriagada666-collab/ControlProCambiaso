import type { Db } from '@controlpro/platform';
import {
  toAuditEvent,
  type AuditEventInput,
  type AuditEventRow,
  type AuditQuery,
} from './domain.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const asUuid = (value: string | null | undefined): string | null =>
  value && UUID.test(value) ? value : null;

const asJson = (value: unknown): string | null =>
  value === undefined || value === null ? null : JSON.stringify(value);

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

interface Filters {
  conditions: string[];
  params: unknown[];
}

const buildFilters = (query: Partial<AuditQuery>): Filters => {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const add = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  if (query.service) conditions.push(`service = ${add(query.service)}`);
  if (query.module) conditions.push(`module = ${add(query.module)}`);
  if (query.action) conditions.push(`action = ${add(query.action)}`);
  if (query.entity) conditions.push(`entity = ${add(query.entity)}`);
  if (query.entityId) conditions.push(`entity_id = ${add(query.entityId)}`);
  if (query.userId) conditions.push(`user_id = ${add(query.userId)}::uuid`);
  if (query.username) conditions.push(`username = ${add(query.username)}`);
  if (query.result) conditions.push(`result = ${add(query.result)}`);
  if (query.correlationId) conditions.push(`correlation_id = ${add(query.correlationId)}`);
  if (query.dateFrom) conditions.push(`occurred_at >= ${add(query.dateFrom)}::date`);
  if (query.dateTo) {
    conditions.push(`occurred_at < (${add(query.dateTo)}::date + INTERVAL '1 day')`);
  }
  if (query.q) {
    const term = add(`%${escapeLike(query.q)}%`);
    conditions.push(
      `(username ILIKE ${term} OR action ILIKE ${term} OR entity ILIKE ${term} OR entity_id ILIKE ${term} OR reason ILIKE ${term})`,
    );
  }

  return { conditions, params };
};

export class AuditRepository {
  constructor(private readonly db: Db) {}

  async record(input: AuditEventInput): Promise<AuditEventRow> {
    const result = await this.db.query(
      `SELECT * FROM sp_audit_record($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb)`,
      [
        input.service,
        input.module,
        input.action,
        input.entity,
        input.entityId ?? null,
        asUuid(input.userId),
        input.username,
        input.role,
        input.result,
        input.reason ?? null,
        input.ip ?? null,
        input.correlationId ?? null,
        asJson(input.before),
        asJson(input.after),
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('La función sp_audit_record no devolvió el evento creado');
    return toAuditEvent(row);
  }

  async list(
    query: AuditQuery,
  ): Promise<{ rows: AuditEventRow[]; total: number }> {
    const { conditions, params } = buildFilters(query);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const count = await this.db.query(
      `SELECT count(*)::int AS total FROM audit_events ${where}`,
      params,
    );
    const total = Number(count.rows[0]?.total ?? 0);

    const limit = `$${params.length + 1}`;
    const offset = `$${params.length + 2}`;
    const result = await this.db.query(
      `SELECT * FROM v_audit_events_full ${where}
        ORDER BY occurred_at DESC, id DESC
        LIMIT ${limit} OFFSET ${offset}`,
      [...params, query.pageSize, (query.page - 1) * query.pageSize],
    );

    return { rows: result.rows.map(toAuditEvent), total };
  }

  async find(id: string): Promise<AuditEventRow | null> {
    const result = await this.db.query(`SELECT * FROM v_audit_events_full WHERE id = $1`, [id]);
    const row = result.rows[0];
    return row ? toAuditEvent(row) : null;
  }

  async trace(correlationId: string): Promise<AuditEventRow[]> {
    const result = await this.db.query(
      `SELECT * FROM v_audit_events_full WHERE correlation_id = $1 ORDER BY occurred_at`,
      [correlationId],
    );
    return result.rows.map(toAuditEvent);
  }

  async stats(dateFrom: string, dateTo: string): Promise<Record<string, unknown>> {
    const result = await this.db.query(
      `SELECT sp_audit_stats($1::date::timestamptz, ($2::date + 1)::timestamptz) AS stats`,
      [dateFrom, dateTo],
    );
    const value = result.rows[0]?.stats;
    if (value === null || value === undefined) return {};
    return typeof value === 'string' ? (JSON.parse(value) as Record<string, unknown>) : (value as Record<string, unknown>);
  }

  async export(query: Partial<AuditQuery>, limit = 10_000): Promise<AuditEventRow[]> {
    const { conditions, params } = buildFilters(query);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await this.db.query(
      `SELECT * FROM v_audit_events_full ${where}
        ORDER BY occurred_at DESC, id DESC
        LIMIT $${params.length + 1}`,
      [...params, limit],
    );
    return result.rows.map(toAuditEvent);
  }
}
