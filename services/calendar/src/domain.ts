import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Hora HH:MM');
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color hexadecimal');

export const HOLIDAY_KINDS = ['CIVIL', 'RELIGIOSO', 'INSTITUCIONAL', 'REGIONAL'] as const;

export const shiftCreateSchema = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, 'Código alfanumérico'),
  name: z.string().trim().min(2).max(120),
  startTime: time,
  endTime: time,
  breakMinutes: z.number().int().min(0).max(480).default(0),
  color: color.default('#0EA5E9'),
});

export const shiftUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  startTime: time,
  endTime: time,
  breakMinutes: z.number().int().min(0).max(480).default(0),
  color,
  active: z.boolean().default(true),
});

export const assignmentCreateSchema = z
  .object({
    workerId: z.uuid(),
    departmentId: z.uuid(),
    weekday: z.number().int().min(1).max(7),
    validFrom: isoDate,
    validTo: z.union([isoDate, z.null()]).optional(),
  })
  .refine((value) => !value.validTo || value.validTo >= value.validFrom, {
    message: 'El fin de vigencia no puede ser anterior al inicio',
    path: ['validTo'],
  });

export const holidaySchema = z.object({
  date: isoDate,
  name: z.string().trim().min(2).max(160),
  kind: z.enum(HOLIDAY_KINDS).default('CIVIL'),
  isWorkday: z.boolean().default(false),
});

export const calendarRangeSchema = z.object({
  dateFrom: isoDate,
  dateTo: isoDate,
});

const MAX_GANTT_DAYS = 366;

export const ganttQuerySchema = calendarRangeSchema
  .extend({
    workerId: z.uuid().optional(),
    departmentId: z.uuid().optional(),
  })
  .refine((value) => value.dateTo >= value.dateFrom, {
    message: 'El rango de fechas está invertido',
    path: ['dateTo'],
  })
  .refine(
    (value) =>
      (Date.parse(`${value.dateTo}T00:00:00Z`) - Date.parse(`${value.dateFrom}T00:00:00Z`)) /
        86_400_000 <=
      MAX_GANTT_DAYS,
    { message: 'El rango máximo es de 366 días', path: ['dateTo'] },
  );

export const assignmentListSchema = z.object({
  workerId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
});

export type ShiftCreateInput = z.infer<typeof shiftCreateSchema>;
export type ShiftUpdateInput = z.infer<typeof shiftUpdateSchema>;
export type AssignmentCreateInput = z.infer<typeof assignmentCreateSchema>;
export type HolidayInput = z.infer<typeof holidaySchema>;
export type GanttQuery = z.infer<typeof ganttQuerySchema>;
