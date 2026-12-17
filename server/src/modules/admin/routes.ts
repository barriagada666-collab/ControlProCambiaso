import type { FastifyInstance } from 'fastify';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../../db/client.js';
import {
  appParameters,
  appUsers,
  attendanceHistory,
  configurationAuditLogs,
  importBatches,
  type AppUserRow,
} from '../../db/schema.js';
import { ROLES, requireRole } from '../../plugins/auth.js';
import { badRequest, conflict, notFound } from '../../plugins/errors.js';
import { appendConfigAudit } from '../schedules/repository.js';

const DEFAULT_SYSTEM_PARAMS = {
  minAttendanceThreshold: 0.85,
  maxConsecutiveAbsences: 3,
  workingDays: [1, 2, 3, 4, 5],
  defaultShift: 'Mañana' as const,
};

const DEFAULT_REASONS = [
  'Enfermedad / Reposo médico',
  'Trámite personal',
  'Permiso sindical',
  'Emergencia familiar',
  'Derivado a IST',
  'Locomoción / Atraso',
  'Capacitación interna',
  'Comisión de servicio',
  'Sin aviso previo',
];

const MENU_KEYS = [
  'inicio',
  'calendario',
  'trabajadores',
  'importacion',
  'informes',
  'mantenedores',
  'administracion',
] as const;

const DEFAULT_ROLE_PERMISSIONS = {
  ADMIN: [...MENU_KEYS],
  SUPERVISOR: ['inicio', 'calendario', 'trabajadores', 'importacion', 'informes', 'mantenedores'],
  VIEWER: ['inicio', 'calendario', 'trabajadores', 'informes'],
};

const systemParamsSchema = z.object({
  minAttendanceThreshold: z.number().min(0.1).max(1),
  maxConsecutiveAbsences: z.number().int().min(1).max(30),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  defaultShift: z.enum(['Mañana', 'Tarde']),
}).strict();

const reasonsSchema = z.array(z.string().trim().min(2).max(120)).min(1).max(50);

const menuKeyEnum = z.enum(MENU_KEYS);
const rolePermissionsSchema = z.object({
  ADMIN: z.array(menuKeyEnum).min(1),
  SUPERVISOR: z.array(menuKeyEnum).min(1),
  VIEWER: z.array(menuKeyEnum).min(1),
}).strict();

const userIdParamsSchema = z.object({ id: z.string().uuid('ID de usuario inválido') });

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/, 'Usuario inválido (solo letras, números, ., _, -)'),
  name: z.string().trim().min(2).max(120),
  role: z.enum(ROLES),
  active: z.boolean().default(true),
}).strict();

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
}).strict().refine(d => Object.keys(d).length > 0, { message: 'Debes indicar al menos un campo para actualizar.' });

const countActiveAdmins = async (db: AppDb): Promise<number> => {
  const rows = await db
    .select({ id: appUsers.id })
    .from(appUsers)
    .where(sql`${appUsers.role} = 'ADMIN' AND ${appUsers.active} = true`);
  return rows.length;
};

const safeJsonParse = <T>(raw: string | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const serializeUser = (row: AppUserRow) => ({
  id: row.id,
  username: row.username,
  name: row.name,
  role: row.role,
  active: row.active,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const registerAdminRoutes = (app: FastifyInstance, db: AppDb): void => {
  /** Lista usuarios configurados en Administración. */
  app.get('/api/users', { preHandler: requireRole('ADMIN') }, async () => {
    const rows = await db
      .select()
      .from(appUsers)
      .orderBy(asc(appUsers.role), asc(appUsers.name));
    return rows.map(serializeUser);
  });

  app.post('/api/users', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const input = createUserSchema.parse(request.body);
    const [existing] = await db
      .select({ id: appUsers.id })
      .from(appUsers)
      .where(sql`lower(${appUsers.username}) = lower(${input.username})`)
      .limit(1);
    if (existing) throw conflict('Ya existe un usuario con ese nombre de acceso.');

    const [created] = await db
      .insert(appUsers)
      .values({
        username: input.username.toLowerCase(),
        name: input.name,
        role: input.role,
        active: input.active,
      })
      .returning();
    if (!created) throw new Error('No se pudo crear el usuario.');
    return reply.code(201).send(serializeUser(created));
  });

  app.patch('/api/users/:id', { preHandler: requireRole('ADMIN') }, async request => {
    const { id } = userIdParamsSchema.parse(request.params);
    const input = updateUserSchema.parse(request.body);

    return db.transaction(async tx => {
      const [existing] = await tx.select().from(appUsers).where(eq(appUsers.id, id)).limit(1);
      if (!existing) throw notFound('Usuario no encontrado.');

      const removesAdmin =
        existing.role === 'ADMIN' &&
        existing.active &&
        ((input.role !== undefined && input.role !== 'ADMIN') || input.active === false);
      if (removesAdmin && (await countActiveAdmins(tx)) <= 1) {
        throw badRequest('Debe permanecer al menos un administrador activo en el sistema.');
      }

      const [updated] = await tx
        .update(appUsers)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(appUsers.id, id))
        .returning();
      if (!updated) throw notFound('Usuario no encontrado.');
      await appendConfigAudit(tx, {
        entityType: 'USER',
        entityId: updated.id,
        action: 'UPDATE',
        previousConfig: { role: existing.role, active: existing.active, name: existing.name },
        newConfig: { role: updated.role, active: updated.active, name: updated.name },
        changedBy: request.user?.username ?? 'admin',
      });
      return serializeUser(updated);
    });
  });

  app.post('/api/users/:id/toggle', { preHandler: requireRole('ADMIN') }, async request => {
    const { id } = userIdParamsSchema.parse(request.params);
    return db.transaction(async tx => {
      const [existing] = await tx.select().from(appUsers).where(eq(appUsers.id, id)).limit(1);
      if (!existing) throw notFound('Usuario no encontrado.');

      const nextActive = !existing.active;
      if (existing.role === 'ADMIN' && !nextActive && (await countActiveAdmins(tx)) <= 1) {
        throw badRequest('No puedes desactivar al último administrador activo.');
      }

      const [updated] = await tx
        .update(appUsers)
        .set({ active: nextActive, updatedAt: new Date() })
        .where(eq(appUsers.id, id))
        .returning();
      if (!updated) throw notFound('Usuario no encontrado.');
      await appendConfigAudit(tx, {
        entityType: 'USER',
        entityId: updated.id,
        action: nextActive ? 'ACTIVATE' : 'DEACTIVATE',
        previousConfig: { active: existing.active },
        newConfig: { active: updated.active },
        changedBy: request.user?.username ?? 'admin',
      });
      return serializeUser(updated);
    });
  });

  /** Parámetros globales (umbral asistencia, motivos frecuentes y permisos por rol). */
  app.get('/api/parameters', async () => {
    const rows = await db.select().from(appParameters);
    const byKey = new Map(rows.map(r => [r.key, r.value]));
    return {
      system: safeJsonParse(byKey.get('system'), DEFAULT_SYSTEM_PARAMS),
      reasons: safeJsonParse(byKey.get('reasons'), DEFAULT_REASONS),
      rolePermissions: safeJsonParse(byKey.get('rolePermissions'), DEFAULT_ROLE_PERMISSIONS),
    };
  });

  app.put('/api/parameters/reasons', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const list = reasonsSchema.parse(request.body);
    const deduplicated = Array.from(new Set(list));
    const serialized = JSON.stringify(deduplicated);
    await db
      .insert(appParameters)
      .values({ key: 'reasons', value: serialized, updatedAt: new Date(), updatedBy: request.user?.username ?? 'system' })
      .onConflictDoUpdate({
        target: appParameters.key,
        set: { value: serialized, updatedAt: new Date(), updatedBy: request.user?.username ?? 'system' },
      });
    await appendConfigAudit(db, {
      entityType: 'PARAMETER_REASONS',
      entityId: 'reasons',
      action: 'UPDATE',
      newConfig: { count: deduplicated.length },
      changedBy: request.user?.username ?? 'system',
    });
    return { reasons: deduplicated };
  });

  app.put('/api/parameters/system', { preHandler: requireRole('ADMIN') }, async request => {
    const params = systemParamsSchema.parse(request.body);
    const clean = {
      ...params,
      workingDays: Array.from(new Set(params.workingDays)).sort((a, b) => a - b),
    };
    const serialized = JSON.stringify(clean);
    await db
      .insert(appParameters)
      .values({ key: 'system', value: serialized, updatedAt: new Date(), updatedBy: request.user?.username ?? 'system' })
      .onConflictDoUpdate({
        target: appParameters.key,
        set: { value: serialized, updatedAt: new Date(), updatedBy: request.user?.username ?? 'system' },
      });
    await appendConfigAudit(db, {
      entityType: 'PARAMETER_SYSTEM',
      entityId: 'system',
      action: 'UPDATE',
      newConfig: clean,
      changedBy: request.user?.username ?? 'admin',
    });
    return { system: clean };
  });

  app.put('/api/parameters/rolePermissions', { preHandler: requireRole('ADMIN') }, async request => {
    const parsed = rolePermissionsSchema.parse(request.body);
    const adminPerms = new Set(parsed.ADMIN);
    adminPerms.add('inicio');
    adminPerms.add('administracion');
    const normalized = {
      ADMIN: Array.from(adminPerms),
      SUPERVISOR: Array.from(new Set(parsed.SUPERVISOR)),
      VIEWER: Array.from(new Set(parsed.VIEWER)),
    };
    const serialized = JSON.stringify(normalized);
    await db
      .insert(appParameters)
      .values({ key: 'rolePermissions', value: serialized, updatedAt: new Date(), updatedBy: request.user?.username ?? 'system' })
      .onConflictDoUpdate({
        target: appParameters.key,
        set: { value: serialized, updatedAt: new Date(), updatedBy: request.user?.username ?? 'system' },
      });
    await appendConfigAudit(db, {
      entityType: 'ROLE_PERMISSIONS',
      entityId: 'rolePermissions',
      action: 'UPDATE',
      newConfig: normalized,
      changedBy: request.user?.username ?? 'admin',
    });
    return { rolePermissions: normalized };
  });

  const exportAuditSchema = z.object({
    format: z.enum(['CSV', 'XLSX', 'PDF', 'JSON']),
    module: z.string().trim().min(1).max(60),
    scope: z.string().trim().max(160).default('General'),
    fileName: z.string().trim().max(180).optional(),
    rowCount: z.coerce.number().int().min(0).max(500_000).default(0),
  }).strict();

  /** Registra trazabilidad de exportaciones CSV/XLSX/PDF en la bitácora persistente. */
  app.post('/api/admin/audit/export', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const input = exportAuditSchema.parse(request.body);
    await appendConfigAudit(db, {
      entityType: 'EXPORT',
      entityId: `${input.module}-${input.format}-${Date.now()}`,
      sectionName: input.scope,
      action: `EXPORT_${input.format}`,
      newConfig: {
        module: input.module,
        format: input.format,
        scope: input.scope,
        fileName: input.fileName,
        rowCount: input.rowCount,
        correlationId: request.id,
      },
      changedBy: request.user?.username ?? 'system',
      reason: `Exportación ${input.format} desde ${input.module}`,
    });
    return reply.code(201).send({ recorded: true });
  });

  /** Auditoría consolidada para el módulo ADMINISTRACIÓN. */
  app.get('/api/admin/audit', { preHandler: requireRole('ADMIN') }, async () => {
    const [changes, batches, configChanges] = await Promise.all([
      db.select().from(attendanceHistory).orderBy(desc(attendanceHistory.changedAt)).limit(80),
      db
        .select({
          id: importBatches.id,
          sourceType: importBatches.sourceType,
          sourceName: importBatches.sourceName,
          importedBy: importBatches.importedBy,
          acceptedCount: importBatches.acceptedCount,
          rejectedCount: importBatches.rejectedCount,
          modifiedCount: importBatches.modifiedCount,
          status: importBatches.status,
          createdAt: importBatches.createdAt,
          rolledBackAt: importBatches.rolledBackAt,
          rolledBackBy: importBatches.rolledBackBy,
        })
        .from(importBatches)
        .orderBy(desc(importBatches.createdAt))
        .limit(40),
      db.select().from(configurationAuditLogs).orderBy(desc(configurationAuditLogs.changedAt)).limit(80),
    ]);

    return {
      changes: changes.map(c => ({
        ...c,
        dateKey: String(c.dateKey).slice(0, 10),
        changedAt: c.changedAt.toISOString(),
      })),
      batches: batches.map(b => ({
        ...b,
        createdAt: b.createdAt.toISOString(),
        rolledBackAt: b.rolledBackAt?.toISOString() ?? null,
      })),
      configChanges: configChanges.map(cfg => ({
        id: cfg.id,
        entityType: cfg.entityType,
        entityId: cfg.entityId,
        sectionName: cfg.sectionName ?? null,
        action: cfg.action,
        reason: cfg.reason ?? null,
        changedBy: cfg.changedBy ?? null,
        changedAt: cfg.changedAt.toISOString(),
      })),
    };
  });
};
