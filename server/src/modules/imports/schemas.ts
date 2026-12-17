import { z } from 'zod';
import { ATTENDANCE_STATUSES } from '../../domain/attendance.js';
import { isValidDateKey } from '../../domain/dates.js';
import { createWorkerSchema } from '../workers/schemas.js';

const dateKeySchema = z.string().refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).');
const typeCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9_/]{1,30}$/, 'Código de novedad inválido.');

export const SOURCE_TYPES = [
  'OUTLOOK_TEXT',
  'FILE_XLSX',
  'FILE_XLS',
  'FILE_CSV',
  'FILE_PDF',
  'FILE_DOCX',
  'FILE_DOC',
  'FILE_TXT',
  'FILE_EML',
  'FILE_MSG',
] as const;

export const importBatchIdParamsSchema = z.object({
  id: z.string().uuid('Id de lote inválido.'),
});

export const importMatchPreviewSchema = z.object({
  candidates: z.array(
    z.object({
      key: z.string().trim().max(120).optional(),
      rut: z.string().trim().max(20).optional(),
      name: z.string().trim().max(160).optional(),
      section: z.string().trim().max(80).optional(),
      dateKey: dateKeySchema.optional(),
    }).strict()
  ).min(1).max(5000),
}).strict();

export const commitImportSchema = z.object({
  sourceType: z.enum(SOURCE_TYPES),
  sourceName: z.string().trim().min(1).max(200),
  rawExcerpt: z.string().max(4000).optional(),
  rejectedCount: z.coerce.number().int().min(0).default(0),
  modifiedCount: z.coerce.number().int().min(0).default(0),
  reactivateWorkerIds: z.array(z.string().uuid('Id de trabajador inválido.')).max(500).default([]),
  newWorkers: z.array(createWorkerSchema).max(500).default([]),
  records: z.array(
    z.object({
      workerId: z.string().uuid('Id de trabajador inválido.').optional(),
      workerRut: z.string().trim().max(20).optional(),
      dateKey: dateKeySchema,
      status: z.enum(ATTENDANCE_STATUSES).optional(),
      typeCode: typeCodeSchema.optional(),
      section: z.string().trim().max(80).optional(),
      reason: z.string().trim().max(300).optional(),
      comment: z.string().trim().max(500).optional(),
      documentRef: z.string().trim().max(250).optional(),
      scheduleCode: z.enum(['MANANA', 'TARDE', 'NOCHE']).optional(),
      rotatingShiftCode: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
      periodEndDate: dateKeySchema.optional(),
      scheduledHours: z.coerce.number().min(0).max(24).optional(),
      workedHours: z.coerce.number().min(0).max(24).optional(),
      actualStartTime: z.string().trim().max(5).optional(),
      actualEndTime: z.string().trim().max(5).optional(),
      lateMinutes: z.coerce.number().int().min(0).max(1440).optional(),
      earlyExitMinutes: z.coerce.number().int().min(0).max(1440).optional(),
      exitMode: z.enum(['EARLY_EXIT', 'TEMPORARY_EXIT']).optional(),
      authorizedBy: z.string().trim().max(80).optional(),
      notifiedBy: z.string().trim().max(120).optional(),
      authorizedException: z.boolean().optional(),
    }).strict().refine(
      r => (r.workerId !== undefined || !!r.workerRut) && (r.status !== undefined || r.typeCode !== undefined),
      { message: 'Cada registro requiere trabajador (ID o RUT) y novedad (status o typeCode).' }
    )
  ).max(5000),
}).strict().refine(
  data => data.newWorkers.length > 0 || data.records.length > 0,
  { message: 'Debes confirmar al menos un trabajador o registro de asistencia para importar.' }
);
