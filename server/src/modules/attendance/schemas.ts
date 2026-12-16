import { z } from 'zod';
import { isValidDateKey } from '../../domain/dates';
import { ATTENDANCE_STATUSES } from '../../domain/attendance';

const dateKeySchema = z.string().refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).');
const typeCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{1,30}$/, 'Código de novedad inválido.');
const sourceSchema = z.enum(['MANUAL', 'BULK', 'IMPORT_OUTLOOK', 'IMPORT_FILE', 'ROLLBACK']).default('MANUAL');

export const attendanceParamsSchema = z.object({
  workerId: z.string().uuid('Id de trabajador inválido.'),
  dateKey: dateKeySchema,
});

export const listAttendanceQuerySchema = z.object({
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional(),
  workerId: z.string().uuid().optional(),
}).refine(
  query => !query.from || !query.to || query.from <= query.to,
  { message: 'La fecha desde no puede ser mayor que la fecha hasta.', path: ['from'] }
);

export const listHistoryQuerySchema = z.object({
  workerId: z.string().uuid().optional(),
  dateKey: dateKeySchema.optional(),
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const upsertAttendanceSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES).optional(),
  typeCode: typeCodeSchema.optional(),
  section: z.string().trim().max(80).optional(),
  reason: z.string().trim().max(300).optional(),
  comment: z.string().trim().max(500).optional(),
  documentRef: z.string().trim().max(250).optional(),
  source: sourceSchema.optional(),
}).strict().refine(
  data => data.status !== undefined || data.typeCode !== undefined,
  { message: 'Debes indicar status o typeCode.' }
);

export const bulkUpsertAttendanceSchema = z.object({
  source: sourceSchema.optional(),
  records: z.array(
    z.object({
      workerId: z.string().uuid('Id de trabajador inválido.'),
      dateKey: dateKeySchema,
      status: z.enum(ATTENDANCE_STATUSES).optional(),
      typeCode: typeCodeSchema.optional(),
      section: z.string().trim().max(80).optional(),
      reason: z.string().trim().max(300).optional(),
      comment: z.string().trim().max(500).optional(),
      documentRef: z.string().trim().max(250).optional(),
    }).strict().refine(
      r => r.status !== undefined || r.typeCode !== undefined,
      { message: 'Cada registro debe indicar status o typeCode.' }
    )
  ).min(1, 'Debes enviar al menos un registro.').max(5000, 'Máximo 5000 registros por lote.'),
}).strict();

export const bulkDeleteAttendanceSchema = z.object({
  items: z.array(attendanceParamsSchema).min(1, 'Debes enviar al menos un registro.').max(2000),
}).strict();

export const attendanceSummaryQuerySchema = z.object({
  date: dateKeySchema.optional(),
});
