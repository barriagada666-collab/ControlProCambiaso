import { z } from 'zod';
import { isRole, paginationSchema, type Role } from '@controlpro/platform';

export const passwordSchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(128)
  .regex(/[A-Za-z]/, 'La contraseña debe incluir al menos una letra')
  .regex(/\d/, 'La contraseña debe incluir al menos un número');

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(60).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(512) });

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, 'Solo letras, números, punto, guion y guion bajo')
    .transform((value) => value.toLowerCase()),
  email: z.string().trim().toLowerCase().max(160).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Correo inválido'),
  fullName: z.string().trim().min(3).max(120),
  password: passwordSchema,
  role: z.enum(['ADMIN', 'SUPERVISOR', 'VIEWER']),
  workerId: z.uuid().nullish(),
  departmentIds: z.array(z.uuid()).max(50).default([]),
});

export const updateUserSchema = z.object({
  email: z.string().trim().toLowerCase().max(160).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Correo inválido'),
  fullName: z.string().trim().min(3).max(120),
  role: z.enum(['ADMIN', 'SUPERVISOR', 'VIEWER']),
  active: z.boolean(),
  departmentIds: z.array(z.uuid()).max(50).default([]),
});

export const resetPasswordSchema = z.object({ newPassword: passwordSchema });

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export const listUsersSchema = paginationSchema.extend({
  search: z.string().trim().max(120).optional(),
  role: z.enum(['ADMIN', 'SUPERVISOR', 'VIEWER']).optional(),
  active: z.enum(['true', 'false']).optional(),
});

export const idParamsSchema = z.object({ id: z.uuid() });

export const roleParamsSchema = z.object({ code: z.string().min(1).max(20) });

export const rolePermissionsSchema = z.object({
  permissions: z.array(z.string().min(1).max(80)).min(1).max(100),
});

export interface UserRow {
  id: string;
  username: string;
  email: string;
  full_name: string;
  password_hash: string;
  role_code: Role;
  worker_id: string | null;
  active: boolean;
  must_change_password: boolean;
  failed_attempts: number;
  locked_until: Date | string | null;
  last_login_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  department_ids: string[];
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: Role;
  workerId: string | null;
  active: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  departmentIds: string[];
}

export const toIso = (value: Date | string | null): string | null => {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : value;
};

export const toPublicUser = (row: UserRow): PublicUser => ({
  id: row.id,
  username: row.username,
  email: row.email,
  fullName: row.full_name,
  role: row.role_code,
  workerId: row.worker_id,
  active: row.active,
  mustChangePassword: row.must_change_password,
  lastLoginAt: toIso(row.last_login_at),
  createdAt: toIso(row.created_at) ?? '',
  updatedAt: toIso(row.updated_at) ?? '',
  departmentIds: row.department_ids,
});

export const parseRoleParam = (value: string): Role => {
  const role = value.toUpperCase();
  if (!isRole(role)) throw new Error(`Perfil inválido: ${value}`);
  return role;
};
