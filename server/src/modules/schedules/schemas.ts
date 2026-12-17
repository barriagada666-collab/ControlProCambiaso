import { z } from 'zod';
import { isValidDateKey } from '../../domain/dates.js';
import {
  assertNotForbiddenShift,
  ROTATING_SHIFT_CODES,
  WORK_SCHEDULE_CODES,
} from '../../domain/scheduleEngine.js';

const dateKeySchema = z.string().refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).');
const optionalDateKeySchema = z.union([dateKeySchema, z.literal(''), z.null()]).optional().transform(v => (v ? v : null));
const hhMmSchema = z.string().trim().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Hora inválida (usa HH:mm).');

export const scheduleCodeSchema = z.enum(WORK_SCHEDULE_CODES);

export const rotatingShiftCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .superRefine((val, ctx) => {
    try {
      assertNotForbiddenShift(val);
    } catch (e) {
      ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : 'Turno inválido.' });
      return;
    }
    if (!(ROTATING_SHIFT_CODES as readonly string[]).includes(val)) {
      ctx.addIssue({ code: 'custom', message: 'Solo se permiten Turno A, B, C o D.' });
    }
  });

export const updateWorkScheduleSchema = z.object({
  startTime: hhMmSchema,
  endTime: hhMmSchema,
  enabled: z.boolean(),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Color hexadecimal inválido (#RRGGBB).'),
  validFrom: optionalDateKeySchema,
  validTo: optionalDateKeySchema,
  reason: z.string().trim().max(300).optional(),
}).strict().refine(
  d => !d.validFrom || !d.validTo || d.validFrom <= d.validTo,
  { message: 'La fecha de inicio de vigencia no puede ser posterior al término.', path: ['validFrom'] }
);

const dayCellSchema = z.object({
  morning: z.boolean(),
  afternoon: z.boolean(),
  night: z.boolean(),
  isRestDay: z.boolean(),
}).strict();

export const weeklyMatrixSchema = z.object({
  '0': dayCellSchema,
  '1': dayCellSchema,
  '2': dayCellSchema,
  '3': dayCellSchema,
  '4': dayCellSchema,
  '5': dayCellSchema,
  '6': dayCellSchema,
}).strict();

export const holidayPolicySchema = z.object({
  mode: z.enum(['NO_WORK', 'WORK_ALL', 'MORNING_ONLY', 'MORNING_AFTERNOON', 'ALL_SHIFTS', 'CUSTOM']),
  morning: z.boolean(),
  afternoon: z.boolean(),
  night: z.boolean(),
  customNote: z.string().trim().max(300).optional(),
}).strict();

export const saveSectionScheduleSchema = z.object({
  weeklyMatrix: weeklyMatrixSchema,
  holidayPolicy: holidayPolicySchema,
  validFrom: optionalDateKeySchema,
  validTo: optionalDateKeySchema,
  active: z.boolean().default(true),
  notes: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(300).optional(),
}).strict().refine(
  d => !d.validFrom || !d.validTo || d.validFrom <= d.validTo,
  { message: 'La fecha de inicio no puede ser mayor que el término.', path: ['validFrom'] }
);

export const upsertSectionShiftSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).max(7),
  restDays: z.array(z.number().int().min(0).max(6)).max(7),
  allowedSchedules: z.array(scheduleCodeSchema).max(3),
  rotationCycle: z.object({
    cycleDays: z.number().int().min(1).max(90).default(7),
    sequence: z.array(z.union([scheduleCodeSchema, z.literal('LIB')])).max(30).default(['MANANA']),
    workDaysCount: z.number().int().min(0).max(30).default(5),
    restDaysCount: z.number().int().min(0).max(30).default(2),
    notes: z.string().trim().max(300).optional(),
  }).strict().default({ cycleDays: 7, sequence: ['MANANA'], workDaysCount: 5, restDaysCount: 2 }),
  validFrom: optionalDateKeySchema,
  validTo: optionalDateKeySchema,
  active: z.boolean().default(true),
  notes: z.string().trim().max(400).optional(),
  reason: z.string().trim().max(300).optional(),
}).strict().refine(
  d => !d.validFrom || !d.validTo || d.validFrom <= d.validTo,
  { message: 'Vigencia inválida.', path: ['validFrom'] }
);

export const syncHolidaysSchema = z.object({
  year: z.coerce.number().int().min(1900).max(2050),
}).strict();

export const upsertCustomHolidaySchema = z.object({
  dateKey: dateKeySchema,
  name: z.string().trim().min(3).max(160),
  holidayType: z.enum(['NACIONAL', 'IRRENUNCIABLE', 'REGIONAL', 'COMUNAL', 'TRASLADABLE', 'ESPECIAL']),
  territorialScope: z.string().trim().min(2).max(120).default('Nacional'),
  irrenunciable: z.boolean().default(false),
  movable: z.boolean().default(false),
  source: z.string().trim().min(3).max(160),
}).strict();

export const createExceptionSchema = z.object({
  dateKey: dateKeySchema,
  scope: z.enum(['SECTION', 'WORKER']),
  sectionName: z.string().trim().max(80).optional(),
  workerId: z.string().uuid('Id de trabajador inválido.').optional(),
  workStatus: z.enum(['WORKS', 'RESTS']),
  allowedSchedules: z.array(scheduleCodeSchema).max(3).default([]),
  shiftCode: z.union([rotatingShiftCodeSchema, z.literal(''), z.null()]).optional().transform(v => (v ? v : null)),
  reason: z.string().trim().min(3, 'Debes indicar motivo de la excepción.').max(400),
  legalWarningAck: z.boolean().default(false),
  validFrom: optionalDateKeySchema,
  validTo: optionalDateKeySchema,
}).strict().refine(
  d => (d.scope === 'SECTION' ? Boolean(d.sectionName?.trim()) : Boolean(d.workerId)),
  { message: 'Debes indicar la sección o trabajador afectado por la excepción.' }
);

export const createWorkerAssignmentSchema = z.object({
  sectionName: z.string().trim().min(1).max(80).optional(),
  shiftCode: z.union([rotatingShiftCodeSchema, z.literal(''), z.null()]).optional().transform(v => (v ? v : null)),
  scheduleCode: scheduleCodeSchema,
  workingDays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  restDays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  validFrom: dateKeySchema,
  validTo: optionalDateKeySchema,
  isException: z.boolean().default(false),
  reason: z.string().trim().max(400).optional(),
}).strict().refine(
  d => !d.validTo || d.validFrom <= d.validTo,
  { message: 'Fecha de término no puede ser anterior al inicio.', path: ['validFrom'] }
);
