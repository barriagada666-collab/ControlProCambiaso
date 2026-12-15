import { z } from 'zod';
import { paginationSchema } from '@controlpro/platform';

export const SOURCE_TYPES = ['XLSX', 'XLS', 'CSV', 'PDF', 'TXT', 'JSON', 'PASTE'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const IMPORT_STATUSES = ['RECEIVED', 'ANALYZED', 'IN_REVIEW', 'COMMITTING', 'COMMITTED', 'FAILED'] as const;
export const ROW_KINDS = ['NEW', 'DUPLICATE', 'CONFLICT', 'ERROR'] as const;
export const DECISIONS = [
  'PENDING',
  'ACCEPT_IMPORTED',
  'KEEP_EXISTING',
  'EDITED',
  'MERGE',
  'IGNORE',
  'EXCLUDE',
  'REVIEW',
] as const;
export type Decision = (typeof DECISIONS)[number];

export const ATTENDANCE_STATUSES = ['P', 'AC', 'AS', 'AT', 'PE', 'LIC', 'LB', 'FE', 'Vac'] as const;
export type AttendanceStatusCode = (typeof ATTENDANCE_STATUSES)[number];

export const importCreateSchema = z
  .object({
    sourceType: z.enum(SOURCE_TYPES),
    fileName: z.string().trim().max(255).optional(),
    contentBase64: z.string().min(1).max(20_000_000).optional(),
    text: z.string().min(1).max(5_000_000).optional(),
    autoAnalyze: z.boolean().default(true),
  })
  .refine((value) => Boolean(value.contentBase64) !== Boolean(value.text), {
    message: 'Debe enviar contentBase64 o text (exactamente uno)',
    path: ['contentBase64'],
  });

export const importListSchema = paginationSchema.extend({
  status: z.enum(IMPORT_STATUSES).optional(),
  sourceType: z.enum(SOURCE_TYPES).optional(),
});

export const importRowsQuerySchema = paginationSchema.extend({
  kind: z.enum(ROW_KINDS).optional(),
  decision: z.enum(DECISIONS).optional(),
});

export const decisionDataSchema = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES).optional(),
    checkIn: z.string().trim().max(40).optional(),
    checkOut: z.string().trim().max(40).optional(),
    notes: z.string().trim().max(2000).optional(),
    justification: z.string().trim().max(2000).optional(),
    lateMinutes: z.number().int().min(0).max(1440).optional(),
    noticeReceiver: z.string().trim().max(160).optional(),
    notifiedAt: z.string().trim().max(40).optional(),
  })
  .strict();

export const decideSchema = z.object({
  decision: z.enum(DECISIONS),
  data: decisionDataSchema.optional(),
});

export const bulkDecideSchema = z.object({
  rowIds: z.array(z.uuid()).min(1).max(500),
  decision: z.enum(DECISIONS),
  data: decisionDataSchema.optional(),
});

export type ImportCreateInput = z.infer<typeof importCreateSchema>;
export type DecisionInput = z.infer<typeof decideSchema>;

export interface ImportBatchRecord {
  id: string;
  source_type: SourceType;
  file_name: string | null;
  checksum: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  duplicate_rows: number;
  conflict_rows: number;
  error_rows: number;
  summary: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error_message: string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  committed_by: string | null;
  committed_at: Date | string | null;
}

export interface ImportRowRecord {
  id: string;
  batch_id: string;
  row_number: number;
  raw_data: Record<string, unknown>;
  normalized: Record<string, unknown>;
  worker_id: string | null;
  worker_rut: string | null;
  worker_name: string | null;
  work_date: Date | string | null;
  status_raw: string | null;
  status_code: AttendanceStatusCode | null;
  check_in: string | null;
  check_out: string | null;
  kind: string;
  existing_data: Record<string, unknown> | null;
  imported_data: Record<string, unknown> | null;
  ai_recommendation: string | null;
  ai_reason: string | null;
  decision: Decision;
  decision_data: Record<string, unknown> | null;
  decided_by: string | null;
  decided_at: Date | string | null;
  import_result: Record<string, unknown> | null;
  imported_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : value;

const dateOnly = (value: Date | string | null): string | null => {
  if (value === null) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
};

export interface ImportBatch {
  id: string;
  sourceType: SourceType;
  fileName: string | null;
  checksum: string;
  status: string;
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  conflictRows: number;
  errorRows: number;
  summary: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  committedBy: string | null;
  committedAt: string | null;
}

export const toImportBatch = (row: ImportBatchRecord): ImportBatch => ({
  id: row.id,
  sourceType: row.source_type,
  fileName: row.file_name,
  checksum: row.checksum,
  status: row.status,
  totalRows: row.total_rows,
  validRows: row.valid_rows,
  duplicateRows: row.duplicate_rows,
  conflictRows: row.conflict_rows,
  errorRows: row.error_rows,
  summary: row.summary ?? {},
  result: row.result,
  errorMessage: row.error_message,
  createdBy: row.created_by,
  createdAt: iso(row.created_at) ?? '',
  updatedAt: iso(row.updated_at) ?? '',
  committedBy: row.committed_by,
  committedAt: iso(row.committed_at),
});

export interface ImportRow {
  id: string;
  batchId: string;
  rowNumber: number;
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
  decision: Decision;
  decisionData: Record<string, unknown> | null;
  decidedBy: string | null;
  decidedAt: string | null;
  importResult: Record<string, unknown> | null;
  importedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const toImportRow = (row: ImportRowRecord): ImportRow => ({
  id: row.id,
  batchId: row.batch_id,
  rowNumber: row.row_number,
  rawData: row.raw_data ?? {},
  normalized: row.normalized ?? {},
  workerId: row.worker_id,
  workerRut: row.worker_rut,
  workerName: row.worker_name,
  workDate: dateOnly(row.work_date),
  statusRaw: row.status_raw,
  statusCode: row.status_code,
  checkIn: row.check_in,
  checkOut: row.check_out,
  kind: row.kind,
  existingData: row.existing_data,
  importedData: row.imported_data,
  aiRecommendation: row.ai_recommendation,
  aiReason: row.ai_reason,
  decision: row.decision,
  decisionData: row.decision_data,
  decidedBy: row.decided_by,
  decidedAt: iso(row.decided_at),
  importResult: row.import_result,
  importedAt: iso(row.imported_at),
  createdAt: iso(row.created_at) ?? '',
  updatedAt: iso(row.updated_at) ?? '',
});
