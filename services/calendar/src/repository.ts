import { randomUUID } from 'node:crypto';
import type { Db } from '@controlpro/platform';
import type {
  AssignmentCreateInput,
  HolidayInput,
  ShiftCreateInput,
  ShiftUpdateInput,
} from './domain.js';

type Row = Record<string, unknown>;

const dateOnly = (value: unknown): string =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

export interface CalendarDaysFilters {
  dateFrom: string;
  dateTo: string;
}

export class CalendarRepository {
  constructor(private readonly db: Db) {}

  async shifts(): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT id, code, name, start_time AS "startTime", end_time AS "endTime",
              crosses_midnight AS "crossesMidnight", break_minutes AS "breakMinutes",
              color, active, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM shifts ORDER BY active DESC, name`,
    );
    return result.rows;
  }

  async createShift(input: ShiftCreateInput): Promise<Row> {
    const id = randomUUID();
    const result = await this.db.query(
      `SELECT * FROM sp_shift_create($1, $2, $3, $4, $5, $6, $7)`,
      [id, input.code, input.name, input.startTime, input.endTime, input.breakMinutes, input.color],
    );
    return result.rows[0] ?? {};
  }

  async updateShift(id: string, input: ShiftUpdateInput): Promise<Row | null> {
    const result = await this.db.query(
      `SELECT * FROM sp_shift_update($1, $2, $3, $4, $5, $6, $7)`,
      [id, input.name, input.startTime, input.endTime, input.breakMinutes, input.color, input.active],
    );
    return result.rows[0] ?? null;
  }

  async assignments(filters: { workerId?: string; departmentId?: string }): Promise<Row[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.workerId) {
      params.push(filters.workerId);
      conditions.push(`worker_id = $${params.length}`);
    }
    if (filters.departmentId) {
      params.push(filters.departmentId);
      conditions.push(`department_id = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await this.db.query(
      `SELECT id, worker_id AS "workerId", department_id AS "departmentId", shift_id AS "shiftId",
              shift_code AS "shiftCode", shift_name AS "shiftName", start_time AS "startTime",
              end_time AS "endTime", weekday, valid_from AS "validFrom", valid_to AS "validTo"
         FROM v_shift_assignments ${where}
        ORDER BY worker_id, weekday, valid_from DESC`,
      params,
    );
    return result.rows;
  }

  async assign(id: string, input: AssignmentCreateInput): Promise<Row> {
    const result = await this.db.query(
      `SELECT * FROM sp_shift_assign($1, $2, $3, $4, $5, $6, $7)`,
      [
        randomUUID(),
        input.workerId,
        input.departmentId,
        id,
        input.weekday,
        input.validFrom,
        input.validTo ?? null,
      ],
    );
    return result.rows[0] ?? {};
  }

  async holidays(filters: Partial<CalendarDaysFilters> = {}): Promise<Row[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.dateFrom) {
      params.push(filters.dateFrom);
      conditions.push(`holiday_date >= $${params.length}`);
    }
    if (filters.dateTo) {
      params.push(filters.dateTo);
      conditions.push(`holiday_date <= $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await this.db.query(
      `SELECT id, holiday_date::text AS date, name, kind, is_workday AS "isWorkday"
         FROM v_holidays ${where} ORDER BY holiday_date`,
      params,
    );
    return result.rows;
  }

  async upsertHoliday(input: HolidayInput): Promise<Row> {
    const result = await this.db.query(
      `SELECT * FROM sp_holiday_upsert($1, $2, $3, $4, $5)`,
      [randomUUID(), input.date, input.name, input.kind, input.isWorkday],
    );
    const row = result.rows[0];
    if (!row) return {};
    return {
      id: row.id,
      date: dateOnly(row.holiday_date),
      name: row.name,
      kind: row.kind,
      isWorkday: row.is_workday,
    };
  }

  async deleteHoliday(id: string): Promise<boolean> {
    const result = await this.db.query(`DELETE FROM holidays WHERE id = $1 RETURNING id`, [id]);
    return result.rows.length > 0;
  }

  async days(filters: CalendarDaysFilters): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT day::text AS day, weekday, is_weekend AS "isWeekend", holiday_name AS "holidayName",
              holiday_kind AS "holidayKind", is_workday AS "isWorkday"
         FROM sp_calendar_days($1, $2)`,
      [filters.dateFrom, filters.dateTo],
    );
    return result.rows.map((row) => ({ ...row, day: dateOnly(row.day) }));
  }
}
