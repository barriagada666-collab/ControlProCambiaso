import { z } from 'zod';
import { isValidDateKey } from '../../domain/dates';
import { ATTENDANCE_STATUSES } from '../../domain/attendance';

const dateKeySchema = z.string().refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).');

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

export const upsertAttendanceSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES),
  comment: z.string().trim().max(500).optional(),
}).strict();

export const bulkUpsertAttendanceSchema = z.object({
  records: z.array(
    z.object({
      workerId: z.string().uuid('Id de trabajador inválido.'),
      dateKey: dateKeySchema,
      status: z.enum(ATTENDANCE_STATUSES),
      comment: z.string().trim().max(500).optional(),
    }).strict()
  ).min(1, 'Debes enviar al menos un registro.').max(5000, 'Máximo 5000 registros por lote.'),
}).strict();

export const bulkDeleteAttendanceSchema = z.object({
  items: z.array(attendanceParamsSchema).min(1, 'Debes enviar al menos un registro.').max(2000),
}).strict();

export const attendanceSummaryQuerySchema = z.object({
  date: dateKeySchema.optional(),
});
