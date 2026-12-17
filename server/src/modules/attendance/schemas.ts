import { z } from 'zod';
import { isValidDateKey } from '../../domain/dates.js';
import { ATTENDANCE_STATUSES } from '../../domain/attendance.js';
import { assertNotForbiddenShift, ROTATING_SHIFT_CODES, WORK_SCHEDULE_CODES } from '../../domain/scheduleEngine.js';

const dateKeySchema = z.string().refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).');
const typeCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9_/]{1,30}$/, 'Código de novedad inválido.');
const sourceSchema = z.enum(['MANUAL', 'BULK', 'IMPORT_OUTLOOK', 'IMPORT_FILE', 'ROLLBACK']).default('MANUAL');
const hhMmOptional = z.string().trim().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Hora inválida (usa HH:mm).').optional();
const compensatoryDataSchema = z.object({
  agreementDate: dateKeySchema.optional(),
  compensablePeriod: z.string().trim().max(120).optional(),
  compensationDate: dateKeySchema.optional(),
  agreedHours: z.coerce.number().min(0).max(200).optional(),
  conditions: z.string().trim().max(400).optional(),
  fulfillmentStatus: z.enum(['PENDIENTE', 'PARCIAL', 'CUMPLIDO', 'ANULADO']).optional(),
}).strict().optional();
const rotatingShiftOpt = z
  .union([z.string(), z.null()])
  .optional()
  .transform(v => (v === undefined ? undefined : v === null ? null : (v.trim().toUpperCase() || null)))
  .superRefine((val, ctx) => {
    if (val === undefined || val === null) return;
    try { assertNotForbiddenShift(val); } catch (e) {
      ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : 'Turno inválido.' });
      return;
    }
    if (!(ROTATING_SHIFT_CODES as readonly string[]).includes(val)) {
      ctx.addIssue({ code: 'custom', message: 'Solo se permite Turno A, B, C o D.' });
    }
  });

export const attendanceParamsSchema = z.object({
  workerId: z.string().uuid('Id de trabajador inválido.'),
  dateKey: dateKeySchema,
});

export const listAttendanceQuerySchema = z.object({
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional(),
  workerId: z.string().uuid().optional(),
}).strict().refine(
  query => !query.from || !query.to || query.from <= query.to,
  { message: 'La fecha desde no puede ser mayor que la fecha hasta.', path: ['from'] }
);

export const listHistoryQuerySchema = z.object({
  workerId: z.string().uuid().optional(),
  dateKey: dateKeySchema.optional(),
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
}).strict();

export const upsertAttendanceSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES).optional(),
  typeCode: typeCodeSchema.optional(),
  section: z.string().trim().max(80).optional(),
  reason: z.string().trim().max(300).optional(),
  comment: z.string().trim().max(500).optional(),
  documentRef: z.string().trim().max(250).optional(),
  scheduleCode: z.enum(WORK_SCHEDULE_CODES).optional(),
  rotatingShiftCode: rotatingShiftOpt,
  periodEndDate: dateKeySchema.optional(),
  scheduledStartTime: hhMmOptional,
  scheduledEndTime: hhMmOptional,
  scheduledHours: z.coerce.number().min(0).max(24).optional(),
  workedHours: z.coerce.number().min(0).max(24).optional(),
  actualStartTime: hhMmOptional,
  actualEndTime: hhMmOptional,
  lateMinutes: z.coerce.number().int().min(0).max(1440).optional(),
  earlyExitMinutes: z.coerce.number().int().min(0).max(1440).optional(),
  exitMode: z.enum(['EARLY_EXIT', 'TEMPORARY_EXIT']).optional(),
  crossesMidnight: z.boolean().optional(),
  authorizedException: z.boolean().optional(),
  authorizedBy: z.string().trim().max(80).optional(),
  notifiedBy: z.string().trim().max(120).optional(),
  notifiedAt: z.string().trim().max(40).optional(),
  compensatoryData: compensatoryDataSchema,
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
      scheduleCode: z.enum(WORK_SCHEDULE_CODES).optional(),
      rotatingShiftCode: rotatingShiftOpt,
      periodEndDate: dateKeySchema.optional(),
      scheduledStartTime: hhMmOptional,
      scheduledEndTime: hhMmOptional,
      scheduledHours: z.coerce.number().min(0).max(24).optional(),
      workedHours: z.coerce.number().min(0).max(24).optional(),
      actualStartTime: hhMmOptional,
      actualEndTime: hhMmOptional,
      lateMinutes: z.coerce.number().int().min(0).max(1440).optional(),
      earlyExitMinutes: z.coerce.number().int().min(0).max(1440).optional(),
      exitMode: z.enum(['EARLY_EXIT', 'TEMPORARY_EXIT']).optional(),
      crossesMidnight: z.boolean().optional(),
      authorizedException: z.boolean().optional(),
      authorizedBy: z.string().trim().max(80).optional(),
      notifiedBy: z.string().trim().max(120).optional(),
      notifiedAt: z.string().trim().max(40).optional(),
      compensatoryData: compensatoryDataSchema,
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
}).strict();
