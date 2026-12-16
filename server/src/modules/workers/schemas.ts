import { z } from 'zod';
import { getRutError } from '../../domain/rut';
import { isValidDateKey, todayKey } from '../../domain/dates';

const rutSchema = z.string().trim().min(8).max(20).superRefine((value, ctx) => {
  const error = getRutError(value);
  if (error) ctx.addIssue({ code: 'custom', message: error });
});

const hireDateSchema = z.string()
  .refine(isValidDateKey, 'Fecha inválida (usa YYYY-MM-DD).')
  .refine(value => value <= todayKey(), 'La fecha de contratación no puede ser futura.');

const photoSchema = z.string()
  .max(200_000, 'La foto es demasiado grande.')
  .refine(value => value.startsWith('data:image/'), 'Formato de imagen inválido.');

export const createWorkerSchema = z.object({
  rut: rutSchema,
  name: z.string().trim().min(4, 'Mínimo 4 caracteres.').max(120),
  section: z.string().trim().min(1, 'La sección es obligatoria.').max(80),
  jobTitle: z.string().trim().max(80).default(''),
  hireDate: hireDateSchema,
  photo: photoSchema.optional(),
  shift: z.enum(['Mañana', 'Tarde']).default('Mañana'),
  active: z.boolean().default(true),
}).strict();

export const updateWorkerSchema = createWorkerSchema.partial().strict();

export const workerIdParamsSchema = z.object({
  id: z.string().uuid('Id inválido.'),
});

export const listWorkersQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
  section: z.string().trim().max(80).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateWorkerInput = z.infer<typeof createWorkerSchema>;
export type UpdateWorkerInput = z.infer<typeof updateWorkerSchema>;
export type ListWorkersQuery = z.infer<typeof listWorkersQuerySchema>;
