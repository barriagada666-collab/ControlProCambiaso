import { randomUUID } from 'node:crypto';
import { NotFoundError } from '@controlpro/platform';
import type { Db } from '@controlpro/platform';
import type {
  AttendanceStatusCode,
  Decision,
  ImportBatchRecord,
  ImportRowRecord,
  SourceType,
} from './domain.js';

export interface NewImportRow {
  rawData: Record<string, unknown>;
  normalized: Record<string, unknown>;
  workerId: string | null;
  workerRut: string | null;
  workerName: string | null;
  workDate: string | null;
  statusRaw: string | null;
  statusCode: AttendanceStatusCode | null;
  checkIn: string | null;
  checkOut: string | null;
  kind: string;
  existingData: Record<string, unknown> | null;
  importedData: Record<string, unknown> | null;
  aiRecommendation: string | null;
  aiReason: string | null;
}

export interface CreateBatchInput {
  sourceType: SourceType;
  fileName: string | null;
  checksum: string;
  actorId: string | null;
  rows: NewImportRow[];
  analyze: boolean;
}

export interface BatchListFilter {
  status?: string;
  sourceType?: string;
  createdBy?: string;
  page: number;
  pageSize: number;
}

export interface RowListFilter {
  kind?: string;
  decision?: string;
  page: number;
  pageSize: number;
}

export interface ImportEventRecord {
  id: number;
  batch_id: string;
  row_id: string | null;
  event_type: string;
  detail: Record<string, unknown>;
  actor_id: string | null;
  created_at: Date | string;
}

export class ImportRepository {
  constructor(private readonly db: Db) {}

  async findBatch(id: string): Promise<ImportBatchRecord | null> {
    const result = await this.db.query<ImportBatchRecord>(
      'SELECT * FROM import_batches WHERE id = $1',
      [id],
    );
    return result.rows[0] ?? null;
  }

  async findByChecksum(checksum: string): Promise<ImportBatchRecord | null> {
    const result = await this.db.query<ImportBatchRecord>(
      'SELECT * FROM import_batches WHERE checksum = $1',
      [checksum],
    );
    return result.rows[0] ?? null;
  }

  async createBatch(
    input: CreateBatchInput,
  ): Promise<{ batch: ImportBatchRecord; rows: ImportRowRecord[]; reused: boolean }> {
    const existing = await this.findByChecksum(input.checksum);
    if (existing) {
      return { batch: existing, rows: await this.allRows(existing.id), reused: true };
    }

    const id = randomUUID();
    return this.db.transaction(async (tx) => {
      const created = await tx.query<ImportBatchRecord>(
        'SELECT * FROM sp_import_create_batch($1, $2, $3, $4, $5)',
        [id, input.sourceType, input.fileName, input.checksum, input.actorId],
      );
      const batch = created.rows[0];
      if (!batch) throw new Error('No se pudo crear el lote de importación');

      if (batch.id !== id) {
        const rows = await tx.query<ImportRowRecord>(
          'SELECT * FROM import_rows WHERE batch_id = $1 ORDER BY row_number',
          [batch.id],
        );
        return { batch, rows: rows.rows, reused: true };
      }

      for (const [index, row] of input.rows.entries()) {
        await tx.query(
          `SELECT * FROM sp_import_add_row(
             $1, $2, $3, $4, $5, $6, $7, $8, $9,
             $10, $11, $12, $13, $14, $15, $16, $17, $18
           )`,
          [
            randomUUID(),
            batch.id,
            index + 1,
            JSON.stringify(row.rawData),
            JSON.stringify(row.normalized),
            row.workerId,
            row.workerRut,
            row.workerName,
            row.workDate,
            row.statusRaw,
            row.statusCode,
            row.checkIn,
            row.checkOut,
            row.kind,
            row.existingData ? JSON.stringify(row.existingData) : null,
            row.importedData ? JSON.stringify(row.importedData) : null,
            row.aiRecommendation,
            row.aiReason,
          ],
        );
      }

      const finalBatch = input.analyze
        ? (await tx.query<ImportBatchRecord>('SELECT * FROM sp_import_analyze($1)', [batch.id])).rows[0]!
        : batch;
      const rows = await tx.query<ImportRowRecord>(
        'SELECT * FROM import_rows WHERE batch_id = $1 ORDER BY row_number',
        [batch.id],
      );
      return { batch: finalBatch, rows: rows.rows, reused: false };
    });
  }

  async listBatches(filter: BatchListFilter): Promise<{ rows: ImportBatchRecord[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }
    if (filter.sourceType) {
      params.push(filter.sourceType);
      conditions.push(`source_type = $${params.length}`);
    }
    if (filter.createdBy) {
      params.push(filter.createdBy);
      conditions.push(`created_by = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const count = await this.db.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM import_batches ${where}`,
      params,
    );
    const offset = (filter.page - 1) * filter.pageSize;
    const rows = await this.db.query<ImportBatchRecord>(
      `SELECT * FROM import_batches ${where}
       ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filter.pageSize, offset],
    );
    return { rows: rows.rows, total: count.rows[0]?.total ?? 0 };
  }

  async findRow(id: string): Promise<ImportRowRecord | null> {
    const result = await this.db.query<ImportRowRecord>(
      'SELECT * FROM import_rows WHERE id = $1',
      [id],
    );
    return result.rows[0] ?? null;
  }

  async allRows(batchId: string): Promise<ImportRowRecord[]> {
    const result = await this.db.query<ImportRowRecord>(
      'SELECT * FROM import_rows WHERE batch_id = $1 ORDER BY row_number',
      [batchId],
    );
    return result.rows;
  }

  async listRows(
    batchId: string,
    filter: RowListFilter,
  ): Promise<{ rows: ImportRowRecord[]; total: number }> {
    const conditions = ['batch_id = $1'];
    const params: unknown[] = [batchId];
    if (filter.kind) {
      params.push(filter.kind);
      conditions.push(`kind = $${params.length}`);
    }
    if (filter.decision) {
      params.push(filter.decision);
      conditions.push(`decision = $${params.length}`);
    }
    const where = conditions.join(' AND ');
    const count = await this.db.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM import_rows WHERE ${where}`,
      params,
    );
    const offset = (filter.page - 1) * filter.pageSize;
    const rows = await this.db.query<ImportRowRecord>(
      `SELECT * FROM import_rows WHERE ${where}
       ORDER BY row_number LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filter.pageSize, offset],
    );
    return { rows: rows.rows, total: count.rows[0]?.total ?? 0 };
  }

  async analyze(batchId: string): Promise<ImportBatchRecord> {
    const result = await this.db.query<ImportBatchRecord>(
      'SELECT * FROM sp_import_analyze($1)',
      [batchId],
    );
    const batch = result.rows[0];
    if (!batch) throw new NotFoundError('Lote de importación', batchId);
    return batch;
  }

  async resolve(
    rowId: string,
    decision: Decision,
    data: Record<string, unknown> | undefined,
    actorId: string | null,
  ): Promise<ImportRowRecord> {
    const result = await this.db.query<ImportRowRecord>(
      'SELECT * FROM sp_import_resolve($1, $2, $3, $4)',
      [rowId, decision, data ? JSON.stringify(data) : null, actorId],
    );
    const row = result.rows[0];
    if (!row) throw new NotFoundError('Fila de importación', rowId);
    return row;
  }

  async resolveBulk(
    batchId: string,
    rowIds: string[],
    decision: Decision,
    data: Record<string, unknown> | undefined,
    actorId: string | null,
  ): Promise<ImportRowRecord[]> {
    return this.db.transaction(async (tx) => {
      const resolved: ImportRowRecord[] = [];
      for (const rowId of rowIds) {
        const check = await tx.query<{ id: string }>(
          'SELECT id FROM import_rows WHERE id = $1 AND batch_id = $2',
          [rowId, batchId],
        );
        if (!check.rows[0]) throw new NotFoundError('Fila de importación', rowId);
        const result = await tx.query<ImportRowRecord>(
          'SELECT * FROM sp_import_resolve($1, $2, $3, $4)',
          [rowId, decision, data ? JSON.stringify(data) : null, actorId],
        );
        if (result.rows[0]) resolved.push(result.rows[0]);
      }
      return resolved;
    });
  }

  async prepareCommit(batchId: string): Promise<ImportRowRecord[]> {
    const result = await this.db.query<ImportRowRecord>(
      'SELECT * FROM sp_import_prepare_commit($1)',
      [batchId],
    );
    return result.rows;
  }

  async finish(
    batchId: string,
    actorId: string | null,
    success: boolean,
    result: Record<string, unknown>,
    error: string | null,
  ): Promise<ImportBatchRecord> {
    const updated = await this.db.query<ImportBatchRecord>(
      'SELECT * FROM sp_import_finish($1, $2, $3, $4, $5)',
      [batchId, actorId, success, JSON.stringify(result), error],
    );
    const batch = updated.rows[0];
    if (!batch) throw new NotFoundError('Lote de importación', batchId);
    return batch;
  }

  async listEvents(batchId: string, limit = 100): Promise<ImportEventRecord[]> {
    const result = await this.db.query<ImportEventRecord>(
      `SELECT * FROM import_events WHERE batch_id = $1
       ORDER BY created_at DESC, id DESC LIMIT $2`,
      [batchId, limit],
    );
    return result.rows;
  }
}
