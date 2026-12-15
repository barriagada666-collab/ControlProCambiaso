import { randomUUID } from 'node:crypto';
import type { Db } from '@controlpro/platform';
import type {
  ReportCreateInput,
  ReportListQuery,
  ReportResult,
  ReportRunRow,
} from './domain.js';

export interface CreateRunInput extends ReportCreateInput {
  departmentIds: string[];
  requestedBy: string | null;
  username: string;
  role: string;
  correlationId: string | null;
}

export interface TemplateRow {
  code: string;
  name: string;
  description: string;
  module: string;
  default_format: string;
  active: boolean;
}

export class ReportRepository {
  constructor(private readonly db: Db) {}

  async templates(): Promise<TemplateRow[]> {
    const result = await this.db.query(
      `SELECT code, name, description, module, default_format, active
         FROM report_templates WHERE active ORDER BY module, name`,
    );
    return result.rows as unknown as TemplateRow[];
  }

  async createRun(input: CreateRunInput): Promise<string> {
    const id = randomUUID();
    const result = await this.db.query(
      `SELECT id FROM sp_report_create_run($1, $2, $3::jsonb, $4::uuid[], $5, $6, $7, $8)`,
      [
        id,
        input.template,
        JSON.stringify({
          dateFrom: input.dateFrom ?? null,
          dateTo: input.dateTo ?? null,
          departmentId: input.departmentId ?? null,
          workerId: input.workerId ?? null,
          format: input.format,
        }),
        input.departmentIds,
        input.requestedBy,
        input.username,
        input.role,
        input.correlationId,
      ],
    );
    return String(result.rows[0]?.id ?? id);
  }

  async completeRun(id: string, rowCount: number, result: ReportResult): Promise<void> {
    await this.db.query(`SELECT id FROM sp_report_complete_run($1, $2, $3::jsonb)`, [
      id,
      rowCount,
      JSON.stringify(result),
    ]);
  }

  async failRun(id: string, message: string): Promise<void> {
    await this.db.query(`SELECT id FROM sp_report_fail_run($1, $2)`, [id, message]);
  }

  async findRun(id: string): Promise<ReportRunRow | null> {
    const result = await this.db.query(`SELECT * FROM v_report_runs_full WHERE id = $1`, [id]);
    return (result.rows[0] as unknown as ReportRunRow | undefined) ?? null;
  }

  async listRuns(
    query: ReportListQuery,
    requestedBy: string | null,
  ): Promise<{ rows: ReportRunRow[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (requestedBy) {
      params.push(requestedBy);
      conditions.push(`requested_by = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      conditions.push(`status = $${params.length}`);
    }
    if (query.template) {
      params.push(query.template);
      conditions.push(`template_code = $${params.length}`);
    }
    if (query.dateFrom) {
      params.push(query.dateFrom);
      conditions.push(`created_at >= $${params.length}::date`);
    }
    if (query.dateTo) {
      params.push(query.dateTo);
      conditions.push(`created_at < ($${params.length}::date + 1)`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const countResult = await this.db.query(
      `SELECT count(*)::int AS total FROM v_report_runs_full ${where}`,
      params,
    );
    const offset = (query.page - 1) * query.pageSize;
    const rowsResult = await this.db.query(
      `SELECT * FROM v_report_runs_full ${where}
        ORDER BY created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, offset],
    );
    return {
      rows: rowsResult.rows as unknown as ReportRunRow[],
      total: Number(countResult.rows[0]?.total ?? 0),
    };
  }

  async summary(dateFrom: string, dateTo: string): Promise<Record<string, unknown>> {
    const result = await this.db.query(`SELECT * FROM sp_report_summary($1, $2)`, [dateFrom, dateTo]);
    return result.rows[0] ?? {};
  }

  async templateUsage(): Promise<Array<Record<string, unknown>>> {
    const result = await this.db.query(`SELECT * FROM v_report_template_usage ORDER BY module, code`);
    return result.rows as unknown as Array<Record<string, unknown>>;
  }

  async recentFailures(limit = 10): Promise<Array<Record<string, unknown>>> {
    const result = await this.db.query(
      `SELECT * FROM v_report_recent_failures LIMIT $1`,
      [limit],
    );
    return result.rows as unknown as Array<Record<string, unknown>>;
  }
}
