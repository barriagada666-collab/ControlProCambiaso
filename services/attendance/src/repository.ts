import { randomUUID } from 'node:crypto';
import { NotFoundError, ValidationError, type Db } from '@controlpro/platform';
import type {
  AttendanceCreateInput,
  AttendanceRow,
  AttendanceUpdateInput,
} from './domain.js';

type Row = Record<string, unknown>;

const SELECT = 'SELECT * FROM v_attendance_full';

export interface AttendanceFilters {
  dateFrom?: string;
  dateTo?: string;
  workerId?: string;
  departmentId?: string;
  status?: string;
  source?: string;
  page: number;
  pageSize: number;
  scopeDepartmentIds?: string[] | null;
}

export interface SummaryFilters {
  dateFrom: string;
  dateTo: string;
  workerId?: string;
  departmentId?: string;
  scopeDepartmentIds?: string[] | null;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

export interface BulkResult {
  inserted: AttendanceRow[];
  skipped: Array<{ workerId: string; workDate: string; reason: string }>;
}

const setActor = async (tx: Db, actorId: string | null): Promise<void> => {
  await tx.query("SELECT set_config('app.user_id', $1, true)", [actorId ?? '']);
};

export class AttendanceRepository {
  constructor(private readonly db: Db) {}

  async statuses(): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT code, name, counts_as_attendance AS "countsAsAttendance", is_workday AS "isWorkday",
              color, sort_order AS "sortOrder"
         FROM attendance_statuses ORDER BY sort_order`,
    );
    return result.rows;
  }

  async list(filters: AttendanceFilters): Promise<Page<AttendanceRow>> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    const add = (sql: (placeholder: string) => string, value: unknown): void => {
      params.push(value);
      conditions.push(sql(`$${params.length}`));
    };
    if (filters.dateFrom) add((p) => `work_date >= ${p}`, filters.dateFrom);
    if (filters.dateTo) add((p) => `work_date <= ${p}`, filters.dateTo);
    if (filters.workerId) add((p) => `worker_id = ${p}`, filters.workerId);
    if (filters.departmentId) add((p) => `department_id = ${p}`, filters.departmentId);
    if (filters.status) add((p) => `status = ${p}`, filters.status);
    if (filters.source) add((p) => `source = ${p}`, filters.source);
    if (filters.scopeDepartmentIds) {
      add((p) => `department_id = ANY(${p}::uuid[])`, filters.scopeDepartmentIds);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM attendance_records ${where}`,
      params,
    );
    const result = await this.db.query<AttendanceRow>(
      `${SELECT} ${where}
        ORDER BY work_date DESC, created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filters.pageSize, (filters.page - 1) * filters.pageSize],
    );
    return { rows: result.rows, total: Number(total.rows[0]?.total ?? 0) };
  }

  async findById(id: string): Promise<AttendanceRow | null> {
    const result = await this.db.query<AttendanceRow>(`${SELECT} WHERE id = $1`, [id]);
    return result.rows[0] ?? null;
  }

  async events(id: string, limit = 100): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT id, event_type AS "eventType", before_data AS "beforeData", after_data AS "afterData",
              reason, actor_id AS "actorId", created_at AS "createdAt"
         FROM attendance_events WHERE attendance_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [id, limit],
    );
    return result.rows;
  }

  async register(
    input: AttendanceCreateInput & { departmentId: string },
    actorId: string | null,
  ): Promise<AttendanceRow> {
    const id = randomUUID();
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await this.insert(tx, id, input, actorId);
    });
    const record = await this.findById(id);
    if (!record) throw new NotFoundError('Asistencia', id);
    return record;
  }

  async update(
    id: string,
    input: AttendanceUpdateInput,
    actorId: string | null,
  ): Promise<AttendanceRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query(
        `SELECT sp_attendance_update($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          id,
          input.status,
          input.checkIn || null,
          input.checkOut || null,
          input.lateMinutes,
          input.earlyLeaveMinutes,
          input.overtimeMinutes,
          input.notifiedAt || null,
          input.noticeReceiver || null,
          input.justification,
          input.supportDocumentUrl || null,
          input.notes,
          actorId,
        ],
      );
    });
    const record = await this.findById(id);
    if (!record) throw new NotFoundError('Asistencia', id);
    return record;
  }

  /**
   * Importación masiva en una sola transacción: ante un error crítico se revierte todo.
   * Los duplicados (misma fecha o misma referencia externa) se omiten y se informan.
   */
  async bulkRegister(
    records: Array<AttendanceCreateInput & { departmentId: string }>,
    actorId: string | null,
  ): Promise<BulkResult> {
    return this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      const inserted: AttendanceRow[] = [];
      const skipped: BulkResult['skipped'] = [];
      for (const record of records) {
        const duplicate = await tx.query<{ id: string }>(
          `SELECT id FROM attendance_records
            WHERE (worker_id = $1 AND work_date = $2)
               OR ($3::text IS NOT NULL AND external_ref = $3)
            LIMIT 1`,
          [record.workerId, record.workDate, record.externalRef || null],
        );
        if (duplicate.rows[0]) {
          skipped.push({ workerId: record.workerId, workDate: record.workDate, reason: 'DUPLICADO' });
          continue;
        }
        const id = randomUUID();
        await this.insert(tx, id, record, actorId);
        const row = await tx.query<AttendanceRow>(`${SELECT} WHERE id = $1`, [id]);
        if (row.rows[0]) inserted.push(row.rows[0]);
      }
      return { inserted, skipped };
    });
  }

  async summary(filters: SummaryFilters): Promise<Row[]> {
    const departmentIds = filters.departmentId
      ? [filters.departmentId]
      : (filters.scopeDepartmentIds ?? null);
    const result = await this.db.query(
      `SELECT worker_id AS "workerId", department_id AS "departmentId",
              programmed_days AS "programmedDays", attended_days AS "attendedDays",
              absent_days AS "absentDays", late_days AS "lateDays",
              late_minutes AS "lateMinutes", justified_days AS "justifiedDays",
              attendance_rate AS "attendanceRate"
         FROM sp_attendance_summary($1, $2, $3::uuid[], $4)`,
      [filters.dateFrom, filters.dateTo, departmentIds, filters.workerId ?? null],
    );
    return result.rows.map((row) => ({
      ...row,
      attendanceRate: row.attendanceRate === null ? null : Number(row.attendanceRate),
    }));
  }

  private async insert(
    tx: Db,
    id: string,
    input: AttendanceCreateInput & { departmentId: string },
    actorId: string | null,
  ): Promise<void> {
    const result = await tx.query<AttendanceRow>(
      `SELECT * FROM sp_attendance_register(
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
       )`,
      [
        id,
        input.workerId,
        input.departmentId,
        input.workDate,
        input.status,
        input.checkIn || null,
        input.checkOut || null,
        input.lateMinutes,
        input.earlyLeaveMinutes,
        input.overtimeMinutes,
        input.notifiedAt || null,
        input.noticeReceiver || null,
        input.justification,
        input.supportDocumentUrl || null,
        input.source,
        input.externalRef || null,
        input.notes,
        actorId,
      ],
    );
    if (!result.rows[0]) throw new ValidationError('No se pudo registrar la asistencia');
  }
}
