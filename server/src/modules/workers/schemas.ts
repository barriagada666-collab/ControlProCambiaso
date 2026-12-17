import { z } from 'zod';
import { getRutError } from '../../domain/rut.js';
import { isValidDateKey, MIN_DATE_KEY, todayKey } from '../../domain/dates.js';
import {
  assertNotForbiddenShift,
  ROTATING_SHIFT_CODES,
  SCHEDULE_CODE_TO_WORKER_SHIFT,
  WORK_SCHEDULE_CODES,
  WORKER_SHIFT_TO_SCHEDULE_CODE,
} from '../../domain/scheduleEngine.js';

const rutSchema = z.string().trim().min(8).max(20).superRefine((value, ctx) => {
  const error = getRutError(value);
  if (error) ctx.addIssue({ code: 'custom', message: error });
});

const hireDateSchema = z.string()
  .refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).')
  .refine(value => value >= MIN_DATE_KEY, 'La fecha de contratación debe ser desde 1900 en adelante.')
  .refine(value => value <= todayKey(), 'La fecha de contratación no puede ser futura.');

const SAFE_IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

const photoSchema = z.string()
  .max(200_000, 'La foto es demasiado grande.')
  .refine(value => SAFE_IMAGE_DATA_URL.test(value), 'Formato de imagen inválido (usa PNG, JPEG o WebP en base64).');

const rotatingShiftInputSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform(val => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim().toUpperCase();
    return trimmed ? trimmed : null;
  })
  .superRefine((val, ctx) => {
    if (val === undefined || val === null) return;
    try {
      assertNotForbiddenShift(val);
    } catch (e) {
      ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : 'Turno prohibido.' });
      return;
    }
    if (!(ROTATING_SHIFT_CODES as readonly string[]).includes(val)) {
      ctx.addIssue({ code: 'custom', message: 'Los turnos permitidos son únicamente A, B, C o D.' });
    }
  });

const legacyShiftSchema = z.string().trim().superRefine((val, ctx) => {
  try {
    assertNotForbiddenShift(val);
  } catch (e) {
    ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : 'Turno prohibido.' });
    return;
  }
  if (!['Mañana', 'Tarde', 'Noche'].includes(val)) {
    ctx.addIssue({ code: 'custom', message: 'Jornada permitida: Mañana, Tarde o Noche.' });
  }
}) as z.ZodType<'Mañana' | 'Tarde' | 'Noche'>;

export const syncWorkerScheduleFields = (input: {
  shift?: 'Mañana' | 'Tarde' | 'Noche';
  scheduleCode?: (typeof WORK_SCHEDULE_CODES)[number];
}): { shift?: 'Mañana' | 'Tarde' | 'Noche'; scheduleCode?: (typeof WORK_SCHEDULE_CODES)[number] } => {
  if (input.scheduleCode && !input.shift) {
    return { scheduleCode: input.scheduleCode, shift: SCHEDULE_CODE_TO_WORKER_SHIFT[input.scheduleCode] };
  }
  if (input.shift && !input.scheduleCode) {
    const code = WORKER_SHIFT_TO_SCHEDULE_CODE[input.shift.toLowerCase()] ?? 'MANANA';
    return { shift: input.shift, scheduleCode: code };
  }
  if (input.scheduleCode && input.shift) {
    return { scheduleCode: input.scheduleCode, shift: input.shift };
  }
  return {};
};

export const createWorkerSchema = z.object({
  rut: rutSchema,
  name: z.string().trim().min(4, 'Mínimo 4 caracteres.').max(120),
  section: z.string().trim().min(1, 'La sección es obligatoria.').max(80),
  department: z.string().trim().max(80).default(''),
  jobTitle: z.string().trim().max(80).default(''),
  hireDate: hireDateSchema,
  photo: photoSchema.optional(),
  shift: legacyShiftSchema.default('Mañana'),
  scheduleCode: z.enum(WORK_SCHEDULE_CODES).optional(),
  rotatingShiftCode: rotatingShiftInputSchema,
  active: z.boolean().default(true),
}).strict();

export const updateWorkerSchema = createWorkerSchema.extend({
  photo: photoSchema.nullable().optional(),
}).partial().strict();

export const bulkCreateWorkersSchema = z.object({
  workers: z.array(createWorkerSchema).min(1, 'Debes enviar al menos un trabajador.').max(2000, 'Máximo 2000 trabajadores por lote.'),
}).strict();

export const bulkUpdateWorkersSchema = z.object({
  ids: z.array(z.string().uuid('Id inválido.')).min(1).max(500),
  section: z.string().trim().min(1).max(80).optional(),
  department: z.string().trim().max(80).optional(),
  shift: legacyShiftSchema.optional(),
  scheduleCode: z.enum(WORK_SCHEDULE_CODES).optional(),
  rotatingShiftCode: rotatingShiftInputSchema,
  active: z.boolean().optional(),
}).strict().refine(
  data =>
    data.section !== undefined ||
    data.department !== undefined ||
    data.shift !== undefined ||
    data.scheduleCode !== undefined ||
    data.rotatingShiftCode !== undefined ||
    data.active !== undefined,
  { message: 'Debes indicar al menos un campo a actualizar.' }
);

export const workerIdParamsSchema = z.object({
  id: z.string().uuid('Id inválido.'),
});

export const workerDeletionPreviewSchema = z.object({
  workerIds: z.array(z.string().uuid('Id inválido.')).min(1, 'Selecciona al menos un trabajador.').max(500),
}).strict();

export const workerDeletionExecuteSchema = z.object({
  workerIds: z.array(z.string().uuid('Id inválido.')).min(1, 'Selecciona al menos un trabajador.').max(500),
  mode: z.enum(['LOGICAL', 'PHYSICAL']),
  reason: z.string().trim().min(5, 'Indica el motivo (mínimo 5 caracteres).').max(500),
  confirmation: z.string().trim().min(1).max(80),
  historyPolicy: z.enum(['ANONYMIZE', 'PRESERVE']).default('ANONYMIZE'),
  acknowledgeDependencies: z.literal(true, {
    message: 'Debes reconocer las dependencias que serán afectadas.',
  }),
}).strict();

export const listWorkersQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
  deleted: z.enum(['exclude', 'include', 'only']).default('exclude'),
  section: z.string().trim().max(80).optional(),
  department: z.string().trim().max(80).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
}).strict();

export type CreateWorkerInput = z.infer<typeof createWorkerSchema>;
export type UpdateWorkerInput = z.infer<typeof updateWorkerSchema>;
export type ListWorkersQuery = z.infer<typeof listWorkersQuerySchema>;
