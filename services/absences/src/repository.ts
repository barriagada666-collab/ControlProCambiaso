import { randomUUID } from 'node:crypto';
import { NotFoundError, ValidationError, type Db } from '@controlpro/platform';
import type {
  AbsenceCreateInput,
  AbsenceDocumentInput,
  AbsenceRow,
  AbsenceReviewInput,
} from './domain.js';

type Row = Record<string, unknown>;

const SELECT = 'SELECT * FROM v_absence_full';

export interface AbsenceFilters {
  dateFrom?: string;
  dateTo?: string;
  workerId?: string;
  departmentId?: string;
  typeCode?: string;
  status?: string;
  page: number;
  pageSize: number;
  scopeDepartmentIds?: string[] | null;
}

export interface SummaryFilters {
  dateFrom: string;
  dateTo: string;
  departmentId?: string;
  scopeDepartmentIds?: string[] | null;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

const setActor = async (tx: Db, actorId: string | null): Promise<void> => {
  await tx.query("SELECT set_config('app.user_id', $1, true)", [actorId ?? '']);
};

export class AbsenceRepository {
  constructor(private readonly db: Db) {}

  async types(): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT code, name, category, requires_document AS "requiresDocument",
              is_paid AS "isPaid", counts_as_workday AS "countsAsWorkday",
              sensitive_documents AS "sensitiveDocuments", color, sort_order AS "sortOrder"
         FROM absence_types ORDER BY sort_order`,
    );
    return result.rows;
  }

  async list(filters: AbsenceFilters): Promise<Page<AbsenceRow>> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    const add = (sql: (placeholder: string) => string, value: unknown): void => {
      params.push(value);
      conditions.push(sql(`$${params.length}`));
    };
    if (filters.dateFrom) add((p) => `end_date >= ${p}`, filters.dateFrom);
    if (filters.dateTo) add((p) => `start_date <= ${p}`, filters.dateTo);
    if (filters.workerId) add((p) => `worker_id = ${p}`, filters.workerId);
    if (filters.departmentId) add((p) => `department_id = ${p}`, filters.departmentId);
    if (filters.typeCode) add((p) => `type_code = ${p}`, filters.typeCode);
    if (filters.status) add((p) => `status = ${p}`, filters.status);
    if (filters.scopeDepartmentIds) {
      add((p) => `department_id = ANY(${p}::uuid[])`, filters.scopeDepartmentIds);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM absence_requests ${where}`,
      params,
    );
    const result = await this.db.query<AbsenceRow>(
      `${SELECT} ${where}
        ORDER BY start_date DESC, created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filters.pageSize, (filters.page - 1) * filters.pageSize],
    );
    return { rows: result.rows, total: Number(total.rows[0]?.total ?? 0) };
  }

  async findById(id: string): Promise<AbsenceRow | null> {
    const result = await this.db.query<AbsenceRow>(`${SELECT} WHERE id = $1`, [id]);
    return result.rows[0] ?? null;
  }

  async findByExternalRef(externalRef: string): Promise<AbsenceRow | null> {
    const result = await this.db.query<AbsenceRow>(`${SELECT} WHERE external_ref = $1`, [externalRef]);
    return result.rows[0] ?? null;
  }

  async events(id: string, limit = 100): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT id, event_type AS "eventType", before_data AS "beforeData", after_data AS "afterData",
              reason, actor_id AS "actorId", created_at AS "createdAt"
         FROM absence_events WHERE absence_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [id, limit],
    );
    return result.rows;
  }

  async documents(id: string): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT id, filename, mime_type AS "mimeType", storage_path AS "storagePath",
              sha256, sensitive, uploaded_by AS "uploadedBy", created_at AS "createdAt"
         FROM absence_documents WHERE absence_id = $1 ORDER BY created_at`,
      [id],
    );
    return result.rows;
  }

  async addDocument(
    absenceId: string,
    input: AbsenceDocumentInput,
    actorId: string | null,
  ): Promise<Row> {
    const id = randomUUID();
    const result = await this.db.query(
      `INSERT INTO absence_documents
         (id, absence_id, filename, mime_type, storage_path, sha256, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, filename, mime_type AS "mimeType", storage_path AS "storagePath",
                 sha256, sensitive, uploaded_by AS "uploadedBy", created_at AS "createdAt"`,
      [id, absenceId, input.filename, input.mimeType, input.storagePath, input.sha256 ?? null, actorId],
    );
    if (!result.rows[0]) throw new ValidationError('No se pudo registrar el documento');
    return result.rows[0];
  }

  async create(
    input: AbsenceCreateInput & { departmentId: string },
    actor: { id: string | null; name: string },
  ): Promise<AbsenceRow> {
    const id = randomUUID();
    await this.db.transaction(async (tx) => {
      await setActor(tx, actor.id);
      await tx.query(
        `SELECT sp_absence_create($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          input.workerId,
          input.departmentId,
          input.typeCode,
          input.startDate,
          input.endDate,
          input.reason,
          actor.id,
          actor.name,
          input.documentRef || null,
          input.externalRef || null,
        ],
      );
    });
    const row = await this.findById(id);
    if (!row) throw new NotFoundError('Ausencia', id);
    return row;
  }

  async review(
    id: string,
    input: AbsenceReviewInput,
    reviewer: { id: string | null; name: string },
  ): Promise<AbsenceRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, reviewer.id);
      await tx.query(`SELECT sp_absence_review($1, $2, $3, $4, $5)`, [
        id,
        input.decision,
        input.comment || null,
        reviewer.id,
        reviewer.name,
      ]);
    });
    const row = await this.findById(id);
    if (!row) throw new NotFoundError('Ausencia', id);
    return row;
  }

  async approveVacation(
    id: string,
    reviewer: { id: string | null; name: string },
    comment: string | null,
  ): Promise<AbsenceRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, reviewer.id);
      await tx.query(`SELECT sp_vacation_approve($1, $2, $3, $4)`, [
        id,
        reviewer.id,
        reviewer.name,
        comment,
      ]);
    });
    const row = await this.findById(id);
    if (!row) throw new NotFoundError('Ausencia', id);
    return row;
  }

  async cancel(id: string, actorId: string | null, reason: string): Promise<AbsenceRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query(`SELECT sp_absence_cancel($1, $2, $3)`, [id, actorId, reason]);
    });
    const row = await this.findById(id);
    if (!row) throw new NotFoundError('Ausencia', id);
    return row;
  }

  async summary(filters: SummaryFilters): Promise<Row[]> {
    const departmentIds = filters.departmentId
      ? [filters.departmentId]
      : (filters.scopeDepartmentIds ?? null);
    const result = await this.db.query(
      `SELECT worker_id AS "workerId", department_id AS "departmentId", permits, licenses,
              vacations, unjustified_days AS "unjustifiedDays", total_days AS "totalDays"
         FROM sp_absence_summary($1, $2, $3::uuid[])`,
      [filters.dateFrom, filters.dateTo, departmentIds],
    );
    return result.rows.map((row) => ({
      ...row,
      permits: Number(row.permits),
      licenses: Number(row.licenses),
      vacations: Number(row.vacations),
      unjustifiedDays: Number(row.unjustifiedDays),
      totalDays: Number(row.totalDays),
    }));
  }
}
