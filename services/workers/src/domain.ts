import { z } from 'zod';
import { paginationSchema, toDateKey } from '@controlpro/platform';

const codeSchema = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .regex(/^[A-Za-z0-9_-]+$/, 'Solo letras, números, guion y guion bajo')
  .transform((value) => value.toUpperCase());

const nameSchema = z.string().trim().min(2).max(120);
const descriptionSchema = z.string().trim().max(500).default('');
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora HH:MM');
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');

export const catalogListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).optional(),
  active: z.enum(['true', 'false']).optional(),
  departmentId: z.uuid().optional(),
});

export const departmentInputSchema = z.object({
  code: codeSchema,
  name: nameSchema,
  description: descriptionSchema,
  active: z.boolean().default(true),
});

export const areaInputSchema = z.object({
  departmentId: z.uuid(),
  code: codeSchema,
  name: nameSchema,
  description: descriptionSchema,
  active: z.boolean().default(true),
});

export const positionInputSchema = z.object({
  code: codeSchema,
  name: nameSchema,
  description: descriptionSchema,
  active: z.boolean().default(true),
});

export const shiftInputSchema = z.object({
  name: nameSchema,
  startTime: timeSchema,
  endTime: timeSchema,
  toleranceMinutes: z.number().int().min(0).max(120).default(10),
  breakMinutes: z.number().int().min(0).max(240).default(60),
  active: z.boolean().default(true),
});

export const scheduleInputSchema = z.object({
  name: nameSchema,
  shiftId: z.uuid(),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  active: z.boolean().default(true),
});

export type CatalogKey = 'departments' | 'areas' | 'positions' | 'shifts' | 'schedules';

export const CATALOG_SCHEMAS: Record<CatalogKey, { create: z.ZodType; update: z.ZodType }> = {
  departments: { create: departmentInputSchema, update: departmentInputSchema },
  areas: { create: areaInputSchema, update: areaInputSchema },
  positions: { create: positionInputSchema, update: positionInputSchema },
  shifts: { create: shiftInputSchema, update: shiftInputSchema },
  schedules: { create: scheduleInputSchema, update: scheduleInputSchema },
};

export const CONTRACT_TYPES = ['INDEFINIDO', 'PLAZO_FIJO', 'OBRA_FAENA', 'HONORARIOS', 'PART_TIME'] as const;
export const LABOR_STATUSES = ['ACTIVO', 'INACTIVO', 'LICENCIA', 'FINIQUITO'] as const;

const nullableEmail = z.union([z.email().max(160), z.literal(''), z.null()]).optional();
const nullablePhone = z
  .union([z.string().regex(/^[+0-9 ()-]{6,25}$/, 'Teléfono inválido'), z.literal(''), z.null()])
  .optional();

const workerBase = {
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  secondLastName: z.union([z.string().trim().max(80), z.null()]).optional(),
  email: nullableEmail,
  phone: nullablePhone,
  birthDate: z.union([isoDateSchema, z.null()]).optional(),
  departmentId: z.uuid(),
  areaId: z.union([z.uuid(), z.null()]).optional(),
  positionId: z.uuid(),
  contractType: z.enum(CONTRACT_TYPES),
  laborStatus: z.enum(LABOR_STATUSES).default('ACTIVO'),
  supervisorId: z.union([z.uuid(), z.null()]).optional(),
  scheduleId: z.union([z.uuid(), z.null()]).optional(),
  observations: z.string().trim().max(2000).default(''),
};

export const workerCreateSchema = z.object({
  rut: z.string().trim().min(8).max(14),
  hireDate: isoDateSchema,
  ...workerBase,
});

export const workerUpdateSchema = z.object(workerBase);

export const workerListSchema = paginationSchema.extend({
  search: z.string().trim().max(120).optional(),
  departmentId: z.uuid().optional(),
  areaId: z.uuid().optional(),
  active: z.enum(['true', 'false']).optional(),
  laborStatus: z.enum(LABOR_STATUSES).optional(),
});

export interface WorkerRow {
  id: string;
  rut: string;
  first_name: string;
  last_name: string;
  second_last_name: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  birth_date: string | null;
  hire_date: Date | string;
  termination_date: Date | string | null;
  department_id: string;
  department_name: string;
  department_code: string;
  area_id: string | null;
  area_name: string | null;
  position_id: string;
  position_name: string;
  contract_type: string;
  contract_type_name: string;
  labor_status: string;
  labor_status_name: string;
  supervisor_id: string | null;
  supervisor_name: string | null;
  schedule_id: string | null;
  schedule_name: string | null;
  photo_url: string | null;
  observations: string;
  active: boolean;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface Worker {
  id: string;
  rut: string;
  firstName: string;
  lastName: string;
  secondLastName: string | null;
  fullName: string;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  hireDate: string;
  terminationDate: string | null;
  departmentId: string;
  departmentName: string;
  departmentCode: string;
  areaId: string | null;
  areaName: string | null;
  positionId: string;
  positionName: string;
  contractType: string;
  contractTypeName: string;
  laborStatus: string;
  laborStatusName: string;
  supervisorId: string | null;
  supervisorName: string | null;
  scheduleId: string | null;
  scheduleName: string | null;
  photoUrl: string | null;
  observations: string;
  active: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : value;

export const toWorker = (row: WorkerRow): Worker => ({
  id: row.id,
  rut: row.rut,
  firstName: row.first_name,
  lastName: row.last_name,
  secondLastName: row.second_last_name,
  fullName: row.full_name,
  email: row.email,
  phone: row.phone,
  birthDate: row.birth_date,
  hireDate: toDateKey(row.hire_date) ?? '',
  terminationDate: toDateKey(row.termination_date),
  departmentId: row.department_id,
  departmentName: row.department_name,
  departmentCode: row.department_code,
  areaId: row.area_id,
  areaName: row.area_name,
  positionId: row.position_id,
  positionName: row.position_name,
  contractType: row.contract_type,
  contractTypeName: row.contract_type_name,
  laborStatus: row.labor_status,
  laborStatusName: row.labor_status_name,
  supervisorId: row.supervisor_id,
  supervisorName: row.supervisor_name,
  scheduleId: row.schedule_id,
  scheduleName: row.schedule_name,
  photoUrl: row.photo_url,
  observations: row.observations,
  active: row.active,
  version: row.version,
  createdAt: iso(row.created_at) ?? '',
  updatedAt: iso(row.updated_at) ?? '',
});
