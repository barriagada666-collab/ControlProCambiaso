import { z } from 'zod';
import { toDateKey } from '@controlpro/platform';

export const ABSENCE_TYPE_CODES = ['PE', 'LIC', 'Vac', 'AC', 'AS'] as const;
export const ABSENCE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

export const absenceTypeCodeSchema = z.enum(ABSENCE_TYPE_CODES);
export const absenceStatusSchema = z.enum(ABSENCE_STATUSES);

const isoDate = z.iso.date();
const dateRangeRefine = (value: { startDate: string; endDate: string }): boolean =>
  value.endDate >= value.startDate;
const dateRangeMessage = {
  message: 'La fecha de término no puede ser anterior a la de inicio',
  path: ['endDate'],
};

export const absenceCreateSchema = z
  .object({
    workerId: z.uuid(),
    typeCode: absenceTypeCodeSchema,
    startDate: isoDate,
    endDate: isoDate,
    reason: z.string().trim().min(5).max(500),
    documentRef: z.string().trim().max(500).optional(),
    externalRef: z.string().trim().max(120).optional(),
  })
  .refine(dateRangeRefine, dateRangeMessage);

export const absenceReviewSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    comment: z.string().trim().max(500).optional(),
  })
  .refine((value) => value.decision !== 'REJECTED' || Boolean(value.comment), {
    message: 'Debe indicar el motivo del rechazo',
    path: ['comment'],
  });

export const absenceCancelSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

export const absenceListSchema = z.object({
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  workerId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  typeCode: absenceTypeCodeSchema.optional(),
  status: absenceStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export const absenceSummarySchema = z.object({
  dateFrom: isoDate,
  dateTo: isoDate,
  departmentId: z.uuid().optional(),
});

export const absenceDocumentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(3).max(120),
  storagePath: z.string().trim().min(1).max(1000),
  sha256: z.string().trim().length(64).optional(),
});

export type AbsenceCreateInput = z.infer<typeof absenceCreateSchema>;
export type AbsenceReviewInput = z.infer<typeof absenceReviewSchema>;
export type AbsenceDocumentInput = z.infer<typeof absenceDocumentSchema>;

export interface AbsenceRow {
  id: string;
  worker_id: string;
  department_id: string;
  type_code: string;
  type_name: string;
  category: string;
  requires_document: boolean;
  color: string;
  start_date: Date | string;
  end_date: Date | string;
  days_count: number;
  reason: string;
  status: string;
  requested_by: string | null;
  requested_by_name: string;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_comment: string | null;
  document_ref: string | null;
  external_ref: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  document_count: number;
}

export interface Absence {
  id: string;
  workerId: string;
  departmentId: string;
  typeCode: string;
  typeName: string;
  category: string;
  requiresDocument: boolean;
  color: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason: string;
  status: string;
  requestedBy: string | null;
  requestedByName: string;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewComment: string | null;
  documentRef: string | null;
  externalRef: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  documentCount: number;
}

export const toAbsence = (row: AbsenceRow): Absence => ({
  id: row.id,
  workerId: row.worker_id,
  departmentId: row.department_id,
  typeCode: row.type_code,
  typeName: row.type_name,
  category: row.category,
  requiresDocument: row.requires_document,
  color: row.color,
  startDate: toDateKey(row.start_date) ?? '',
  endDate: toDateKey(row.end_date) ?? '',
  daysCount: row.days_count,
  reason: row.reason,
  status: row.status,
  requestedBy: row.requested_by,
  requestedByName: row.requested_by_name,
  reviewedBy: row.reviewed_by,
  reviewedByName: row.reviewed_by_name,
  reviewedAt: row.reviewed_at,
  reviewComment: row.review_comment,
  documentRef: row.document_ref,
  externalRef: row.external_ref,
  version: row.version,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  documentCount: row.document_count,
});
