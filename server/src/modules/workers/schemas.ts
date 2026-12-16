import { z } from 'zod';
import { getRutError } from '../../domain/rut';
import { isValidDateKey, MIN_DATE_KEY, todayKey } from '../../domain/dates';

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

export const createWorkerSchema = z.object({
  rut: rutSchema,
  name: z.string().trim().min(4, 'Mínimo 4 caracteres.').max(120),
  section: z.string().trim().min(1, 'La sección es obligatoria.').max(80),
  department: z.string().trim().max(80).default(''),
  jobTitle: z.string().trim().max(80).default(''),
  hireDate: hireDateSchema,
  photo: photoSchema.optional(),
  shift: z.enum(['Mañana', 'Tarde']).default('Mañana'),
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
  shift: z.enum(['Mañana', 'Tarde']).optional(),
  active: z.boolean().optional(),
}).strict().refine(
  data => data.section !== undefined || data.department !== undefined || data.shift !== undefined || data.active !== undefined,
  { message: 'Debes indicar al menos un campo a actualizar.' }
);

export const workerIdParamsSchema = z.object({
  id: z.string().uuid('Id inválido.'),
});

export const listWorkersQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
  section: z.string().trim().max(80).optional(),
  department: z.string().trim().max(80).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

export type CreateWorkerInput = z.infer<typeof createWorkerSchema>;
export type UpdateWorkerInput = z.infer<typeof updateWorkerSchema>;
export type ListWorkersQuery = z.infer<typeof listWorkersQuerySchema>;
