import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  paginationMeta,
  requirePermission,
  toHttpError,
  type AuthUser,
} from '@controlpro/platform';
import {
  bulkDecideSchema,
  decideSchema,
  importCreateSchema,
  importListSchema,
  importRowsQuerySchema,
  toImportBatch,
  toImportRow,
  type AttendanceStatusCode,
  type ImportBatchRecord,
  type ImportRowRecord,
} from './domain.js';
import { analyzeTable } from './analyzer.js';
import { parseImport } from './parser.js';
import { ImportRepository } from './repository.js';
import type {
  AttendanceGateway,
  AttendanceImportRecord,
  WorkersDirectory,
} from './directory.js';

const idParamsSchema = z.object({ id: z.uuid() });
const rowParamsSchema = z.object({ id: z.uuid(), rowId: z.uuid() });

export interface ImportDeps {
  workers: WorkersDirectory;
  attendance: AttendanceGateway;
}

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    return toHttpError(error);
  }
};

const actorId = (user: AuthUser | null): string | null =>
  user && z.uuid().safeParse(user.id).success ? user.id : null;

const dateOnly = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

const text = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined;
  const result = String(value).trim();
  return result === '' ? undefined : result;
};

const checksumOf = (sourceType: string, content: string): string =>
  createHash('sha256').update(sourceType).update('\0').update(content).digest('hex');

const minutesOfDay = (instant: string | undefined): number | null => {
  if (!instant) return null;
  const match = /T(\d{2}):(\d{2})/.exec(instant);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

const buildAttendanceRecord = (row: ImportRowRecord): AttendanceImportRecord => {
  const base = row.imported_data ?? {};
  const data = row.decision_data ?? {};
  const value = (key: string): unknown => data[key] ?? base[key];

  const workerId = text(value('workerId')) ?? row.worker_id ?? undefined;
  const workDate = dateOnly(value('workDate')) ?? dateOnly(row.work_date) ?? undefined;
  const status = text(value('status')) ?? row.status_code ?? undefined;
  if (!workerId || !workDate || !status) {
    throw new ValidationError(
      `Fila ${row.row_number}: faltan trabajador, fecha o estado para importar`,
    );
  }

  const checkIn = text(value('checkIn'));
  const checkOut = text(value('checkOut'));
  let lateMinutes = Number(value('lateMinutes') ?? 0);
  if (status === 'AT' && (!Number.isFinite(lateMinutes) || lateMinutes <= 0)) {
    const minutes = minutesOfDay(checkIn);
    if (minutes === null) {
      throw new ValidationError(`Fila ${row.row_number}: AT requiere minutos de atraso o hora de entrada`);
    }
    lateMinutes = Math.max(1, minutes - 8 * 60);
  }

  const notifiedAt = text(value('notifiedAt'));
  const noticeReceiver = text(value('noticeReceiver'));
  if (status === 'AC' && (!notifiedAt || !noticeReceiver)) {
    throw new ValidationError(
      `Fila ${row.row_number}: AC requiere fecha/hora del aviso y receptor`,
    );
  }

  return {
    workerId,
    workDate,
    status: status as AttendanceStatusCode,
    externalRef: `import:${row.batch_id}:${row.row_number}`,
    source: 'IMPORT',
    ...(checkIn ? { checkIn } : {}),
    ...(checkOut ? { checkOut } : {}),
    ...(status === 'AT' ? { lateMinutes } : {}),
    ...(notifiedAt ? { notifiedAt } : {}),
    ...(noticeReceiver ? { noticeReceiver } : {}),
    ...(text(value('justification')) ? { justification: text(value('justification'))! } : {}),
    ...(text(value('notes')) ? { notes: text(value('notes'))! } : {}),
  };
};

export const registerImportRoutes = async (
  app: FastifyInstance,
  deps: ImportDeps,
): Promise<void> => {
  const repo = new ImportRepository(app.db);

  const audit = async (
    request: FastifyRequest,
    action: string,
    entityId: string | null,
    after: unknown,
    before: unknown = null,
  ): Promise<void> => {
    const actor = request.user;
    await app.audit.record({
      userId: actorId(actor),
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'imports',
      action,
      entity: 'import_batches',
      entityId,
      before,
      after,
      result: 'OK',
      correlationId: request.correlationId,
      ip: request.ip,
    });
  };

  const batchFor = async (request: FastifyRequest, id: string): Promise<ImportBatchRecord> => {
    const batch = await repo.findBatch(id);
    if (!batch) throw new NotFoundError('Lote de importación', id);
    const user = request.user;
    const admin = user?.role === 'ADMIN';
    if (!admin && batch.created_by !== user?.id) {
      throw new NotFoundError('Lote de importación', id);
    }
    return batch;
  };

  const rowFor = async (batchId: string, rowId: string): Promise<ImportRowRecord> => {
    const row = await repo.findRow(rowId);
    if (!row || row.batch_id !== batchId) throw new NotFoundError('Fila de importación', rowId);
    return row;
  };

  // -------------------------------------------------------------------------
  // Carga y análisis
  // -------------------------------------------------------------------------
  app.post(
    '/api/v1/imports',
    {
      preHandler: requirePermission('imports:write'),
      schema: { tags: ['importaciones'], summary: 'Cargar y analizar archivo de asistencia' },
    },
    async (request, reply) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const input = importCreateSchema.parse(request.body);
      const content = input.contentBase64 ?? input.text ?? '';
      const table = await guarded(() =>
        parseImport({
          sourceType: input.sourceType,
          fileName: input.fileName,
          contentBase64: input.contentBase64,
          text: input.text,
        }),
      );
      const analyzed = await analyzeTable(table, deps);
      const created = await guarded(() =>
        repo.createBatch({
          sourceType: input.sourceType,
          fileName: input.fileName ?? null,
          checksum: checksumOf(input.sourceType, content),
          actorId: actorId(actor),
          rows: analyzed.rows,
          analyze: input.autoAnalyze,
        }),
      );
      await audit(request, created.reused ? 'IMPORT_REUSED' : 'IMPORT_CREATE', created.batch.id, {
        checksum: created.batch.checksum,
        summary: analyzed.summary,
      });
      return reply.status(created.reused ? 200 : 201).send({
        batch: toImportBatch(created.batch),
        reused: created.reused,
        headers: table.headers,
        rows: created.rows.map(toImportRow),
      });
    },
  );

  app.get(
    '/api/v1/imports',
    {
      preHandler: requirePermission('imports:read'),
      schema: { tags: ['importaciones'], summary: 'Listar lotes de importación' },
    },
    async (request) => {
      const query = importListSchema.parse(request.query);
      const user = request.user;
      const result = await repo.listBatches({
        status: query.status,
        sourceType: query.sourceType,
        createdBy: user?.role === 'ADMIN' ? undefined : user?.id,
        page: query.page,
        pageSize: query.pageSize,
      });
      return {
        data: result.rows.map(toImportBatch),
        pagination: paginationMeta(query, result.total),
      };
    },
  );

  app.get(
    '/api/v1/imports/:id',
    {
      preHandler: requirePermission('imports:read'),
      schema: { tags: ['importaciones'], summary: 'Detalle del lote' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      return toImportBatch(await batchFor(request, id));
    },
  );

  app.get(
    '/api/v1/imports/:id/rows',
    {
      preHandler: requirePermission('imports:read'),
      schema: { tags: ['importaciones'], summary: 'Filas del lote con conflictos y decisiones' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await batchFor(request, id);
      const query = importRowsQuerySchema.parse(request.query);
      const result = await repo.listRows(id, {
        kind: query.kind,
        decision: query.decision,
        page: query.page,
        pageSize: query.pageSize,
      });
      return { data: result.rows.map(toImportRow), pagination: paginationMeta(query, result.total) };
    },
  );

  app.get(
    '/api/v1/imports/:id/events',
    {
      preHandler: requirePermission('imports:read'),
      schema: { tags: ['importaciones'], summary: 'Historial del lote' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await batchFor(request, id);
      return { data: await repo.listEvents(id) };
    },
  );

  app.post(
    '/api/v1/imports/:id/analyze',
    {
      preHandler: requirePermission('imports:write'),
      schema: { tags: ['importaciones'], summary: 'Recalcular resumen del lote' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await batchFor(request, id);
      const batch = await guarded(() => repo.analyze(id));
      await audit(request, 'IMPORT_ANALYZE', id, toImportBatch(batch));
      return toImportBatch(batch);
    },
  );

  // -------------------------------------------------------------------------
  // Resolución de conflictos
  // -------------------------------------------------------------------------
  app.post(
    '/api/v1/imports/:id/rows/:rowId/decision',
    {
      preHandler: requirePermission('imports:write'),
      schema: { tags: ['importaciones'], summary: 'Resolver una fila' },
    },
    async (request) => {
      const { id, rowId } = rowParamsSchema.parse(request.params);
      await batchFor(request, id);
      const before = toImportRow(await rowFor(id, rowId));
      const input = decideSchema.parse(request.body);
      const row = await guarded(() =>
        repo.resolve(rowId, input.decision, input.data, actorId(request.user)),
      );
      await audit(request, 'IMPORT_DECISION', id, toImportRow(row), before);
      return toImportRow(row);
    },
  );

  app.post(
    '/api/v1/imports/:id/decisions/bulk',
    {
      preHandler: requirePermission('imports:write'),
      schema: { tags: ['importaciones'], summary: 'Resolver varias filas' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await batchFor(request, id);
      const input = bulkDecideSchema.parse(request.body);
      const rows = await guarded(() =>
        repo.resolveBulk(id, input.rowIds, input.decision, input.data, actorId(request.user)),
      );
      await audit(request, 'IMPORT_BULK_DECISION', id, {
        decision: input.decision,
        rows: rows.length,
      });
      return { data: rows.map(toImportRow) };
    },
  );

  // -------------------------------------------------------------------------
  // Compromiso contra el servicio de asistencia (nunca su base)
  // -------------------------------------------------------------------------
  app.post(
    '/api/v1/imports/:id/commit',
    {
      preHandler: requirePermission('imports:write'),
      schema: { tags: ['importaciones'], summary: 'Confirmar importación en asistencia' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await batchFor(request, id);
      const actor = actorId(request.user);

      let rows: ImportRowRecord[];
      try {
        rows = await guarded(() => repo.prepareCommit(id));
      } catch (error) {
        throw error;
      }

      let result: Awaited<ReturnType<AttendanceGateway['bulkImport']>>;
      try {
        const records = rows.map(buildAttendanceRecord);
        result =
          records.length > 0
            ? await deps.attendance.bulkImport(records)
            : { inserted: [], skipped: 0 };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Error al importar asistencias';
        await repo.finish(id, actor, false, {}, message);
        await audit(request, 'IMPORT_COMMIT_FAILED', id, { error: message });
        throw error;
      }

      const rowByRef = new Map(
        rows.map((row) => [`import:${row.batch_id}:${row.row_number}`, row.id]),
      );
      const imported = result.inserted.map((item) => ({
        rowId: item.externalRef ? (rowByRef.get(item.externalRef) ?? null) : null,
        attendanceId: item.id,
        externalRef: item.externalRef,
      }));
      const batch = await repo.finish(
        id,
        actor,
        true,
        { imported, skipped: result.skipped },
        null,
      );
      await audit(request, 'IMPORT_COMMIT', id, {
        imported: imported.length,
        skipped: result.skipped,
      });
      return toImportBatch(batch);
    },
  );
};
