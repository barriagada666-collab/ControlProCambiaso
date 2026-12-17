import { z } from 'zod';
import { ATTENDANCE_STATUSES } from '../../domain/attendance.js';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const CODE_PATTERN = /^[A-Z0-9_/]{1,30}$/;

export const catalogIdParamsSchema = z.object({
  id: z.string().uuid('Id de novedad inválido.'),
});

export const listCatalogQuerySchema = z.object({
  active: z.enum(['true', 'false']).optional(),
}).strict();

export const createCatalogSchema = z.object({
  code: z.string().trim().toUpperCase().regex(CODE_PATTERN, 'Código inválido (usa letras mayúsculas, números o _).').optional(),
  name: z.string().trim().min(2, 'Nombre muy corto.').max(80),
  shortCode: z.string().trim().min(1, 'Sigla obligatoria.').max(8),
  baseStatus: z.enum(ATTENDANCE_STATUSES),
  category: z.string().trim().min(2).max(40).optional(),
  statisticalTreatment: z.string().trim().min(2).max(40).optional(),
  allowsPeriod: z.boolean().default(false),
  requiresAuthorization: z.boolean().default(false),
  requiresSchedule: z.boolean().default(false),
  color: z.string().trim().regex(HEX_COLOR, 'Color HEX inválido (#RRGGBB).').default('#64748b'),
  requiresReason: z.boolean().default(false),
  requiresDocument: z.boolean().default(false),
  countsAsAbsence: z.boolean().default(false),
  active: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(200),
}).strict();

export const updateCatalogSchema = z.object({
  name: z.string().trim().min(2, 'Nombre muy corto.').max(80).optional(),
  shortCode: z.string().trim().min(1, 'Sigla obligatoria.').max(8).optional(),
  baseStatus: z.enum(ATTENDANCE_STATUSES).optional(),
  category: z.string().trim().min(2).max(40).optional(),
  statisticalTreatment: z.string().trim().min(2).max(40).optional(),
  allowsPeriod: z.boolean().optional(),
  requiresAuthorization: z.boolean().optional(),
  requiresSchedule: z.boolean().optional(),
  color: z.string().trim().regex(HEX_COLOR, 'Color HEX inválido (#RRGGBB).').optional(),
  requiresReason: z.boolean().optional(),
  requiresDocument: z.boolean().optional(),
  countsAsAbsence: z.boolean().optional(),
  active: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
}).strict();
