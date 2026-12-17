import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { asc, count, eq, ne, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import type { AppDb } from '../../db/client.js';
import {
  aiIntegrations,
  appParameters,
  appUsers,
  attendanceHistory,
  attendanceRecords,
  attendanceTypes,
  chileanHolidays,
  configurationAuditLogs,
  importBatches,
  legacyTodArchive,
  scheduleExceptions,
  sectionSchedules,
  sectionShiftConfigs,
  sections,
  workSchedules,
  workerAssignments,
  workerDeletionBackups,
  workers,
} from '../../db/schema.js';
import { badRequest } from '../../plugins/errors.js';
import { requireRole } from '../../plugins/auth.js';
import { ensureDefaultCatalog } from '../catalog/repository.js';
import {
  appendConfigAudit,
  ensureDefaultWorkSchedules,
  ensureOfficialChileanHolidays,
} from '../schedules/repository.js';
import { buildBackupPayload } from './payload.js';

type DbExecutor = Pick<AppDb, 'select' | 'delete'>;

type ResetMode = 'OPERATIONAL' | 'FULL';

interface ResetTable {
  key: string;
  label: string;
  table: PgTable;
  /** Se elimina también en la modalidad operativa. */
  operational: boolean;
}

const RESET_TABLES: ResetTable[] = [
  { key: 'attendanceHistory', label: 'Historial de cambios de asistencia', table: attendanceHistory, operational: true },
  { key: 'attendanceRecords', label: 'Asistencias y novedades', table: attendanceRecords, operational: true },
  { key: 'importBatches', label: 'Lotes de importación', table: importBatches, operational: true },
  { key: 'scheduleExceptions', label: 'Excepciones de horario', table: scheduleExceptions, operational: true },
  { key: 'workerAssignments', label: 'Asignaciones de turno', table: workerAssignments, operational: true },
  { key: 'workerDeletionBackups', label: 'Respaldos de trabajadores eliminados', table: workerDeletionBackups, operational: false },
  { key: 'workers', label: 'Trabajadores', table: workers, operational: false },
  { key: 'sectionSchedules', label: 'Horarios por sección', table: sectionSchedules, operational: false },
  { key: 'sectionShiftConfigs', label: 'Turnos rotativos por sección', table: sectionShiftConfigs, operational: false },
  { key: 'sections', label: 'Secciones', table: sections, operational: false },
  { key: 'legacyTodArchive', label: 'Archivo heredado TOD', table: legacyTodArchive, operational: false },
  { key: 'configurationAuditLogs', label: 'Auditoría de configuración', table: configurationAuditLogs, operational: false },
];

const PRESERVED_OPERATIONAL: Array<{ key: string; label: string; table: PgTable; reason: string }> = [
  { key: 'workers', label: 'Trabajadores (activos e inactivos)', table: workers, reason: 'La limpieza operativa no toca el mantenedor.' },
  { key: 'attendanceTypes', label: 'Catálogo de asistencia', table: attendanceTypes, reason: 'Configuración necesaria.' },
  { key: 'sections', label: 'Secciones', table: sections, reason: 'Configuración necesaria.' },
  { key: 'sectionSchedules', label: 'Horarios por sección', table: sectionSchedules, reason: 'Configuración necesaria.' },
  { key: 'sectionShiftConfigs', label: 'Turnos rotativos por sección', table: sectionShiftConfigs, reason: 'Configuración necesaria.' },
  { key: 'workSchedules', label: 'Horarios de trabajo', table: workSchedules, reason: 'Configuración necesaria.' },
  { key: 'chileanHolidays', label: 'Feriados', table: chileanHolidays, reason: 'Configuración necesaria.' },
  { key: 'workerDeletionBackups', label: 'Respaldos de trabajadores eliminados', table: workerDeletionBackups, reason: 'Datos de recuperación; se conservan.' },
  { key: 'legacyTodArchive', label: 'Archivo heredado TOD', table: legacyTodArchive, reason: 'Histórico legado; se conserva.' },
  { key: 'appUsers', label: 'Usuarios de la aplicación', table: appUsers, reason: 'Se conservan todos.' },
  { key: 'appParameters', label: 'Parámetros de la aplicación', table: appParameters, reason: 'Configuración necesaria.' },
  { key: 'aiIntegrations', label: 'Integraciones de IA', table: aiIntegrations, reason: 'Configuración necesaria.' },
  { key: 'configurationAuditLogs', label: 'Auditoría de configuración', table: configurationAuditLogs, reason: 'Trazabilidad; se conserva y se agrega el registro de la limpieza.' },
];

const PRESERVED_FULL: Array<{ key: string; label: string; table: PgTable; reason: string }> = [
  { key: 'attendanceTypes', label: 'Catálogo oficial de asistencia', table: attendanceTypes, reason: 'Configuración del sistema; se recrea si falta.' },
  { key: 'workSchedules', label: 'Horarios base de trabajo', table: workSchedules, reason: 'Configuración del sistema.' },
  { key: 'chileanHolidays', label: 'Feriados', table: chileanHolidays, reason: 'Configuración del sistema.' },
  { key: 'appParameters', label: 'Parámetros de la aplicación', table: appParameters, reason: 'Configuración del sistema.' },
  { key: 'aiIntegrations', label: 'Integraciones de IA', table: aiIntegrations, reason: 'Configuración del sistema (incluye claves cifradas).' },
];

const CONFIRMATION: Record<ResetMode, string> = {
  OPERATIONAL: 'LIMPIAR DATOS OPERATIVOS',
  FULL: 'RESTABLECER TODA LA BASE',
};

const resetSchema = z.object({
  mode: z.enum(['OPERATIONAL', 'FULL']),
  confirmation: z.string().trim().min(1).max(80),
  reason: z.string().trim().max(300).optional(),
}).strict();

const countRows = async (db: DbExecutor, table: PgTable): Promise<number> => {
  const [row] = await db.select({ value: count() }).from(table);
  return Number(row?.value ?? 0);
};

const countWhere = async (db: DbExecutor, table: PgTable, where: SQL): Promise<number> => {
  const [row] = await db.select({ value: count() }).from(table).where(where);
  return Number(row?.value ?? 0);
};

const buildPreview = async (db: DbExecutor, mode: ResetMode) => {
  const counts = new Map<string, number>();
  for (const entry of RESET_TABLES) {
    if (mode === 'OPERATIONAL' && !entry.operational) continue;
    counts.set(entry.key, await countRows(db, entry.table));
  }

  const adminCount = await countWhere(db, appUsers, eq(appUsers.role, 'ADMIN'));
  const userCount = await countRows(db, appUsers);
  if (mode === 'FULL') counts.set('appUsers', Math.max(0, userCount - 1));

  const preserved = [] as Array<{ key: string; label: string; count: number; reason: string }>;
  for (const entry of mode === 'OPERATIONAL' ? PRESERVED_OPERATIONAL : PRESERVED_FULL) {
    preserved.push({ key: entry.key, label: entry.label, count: await countRows(db, entry.table), reason: entry.reason });
  }
  if (mode === 'FULL') {
    preserved.unshift({
      key: 'recoveryAdmin',
      label: 'Una cuenta de acceso de recuperación',
      count: userCount > 0 ? 1 : 0,
      reason: adminCount > 0
        ? 'Se conserva una cuenta ADMIN para volver a ingresar.'
        : userCount > 0
          ? 'No hay cuentas ADMIN; se conserva una cuenta activa para no perder el acceso.'
          : 'No hay cuentas registradas; el acceso se gestiona con la autenticación externa.',
    });
  }

  const deleteTables = [...counts.entries()].map(([key, value]) => ({
    key,
    label: RESET_TABLES.find(t => t.key === key)?.label ?? 'Usuarios de la aplicación',
    count: value,
  }));

  const warnings = mode === 'FULL'
    ? [
        'Se eliminarán trabajadores, asistencias, novedades, importaciones, asignaciones, excepciones, secciones y auditoría.',
        'Se conservará una única cuenta de acceso (se prioriza ADMIN). El resto de las cuentas se elimina.',
        'El catálogo, los horarios base y los feriados se conservan y se recrean si faltan.',
        'Las secciones quedarán vacías; créalas nuevamente en Configuración.',
        'Antes de eliminar se genera y verifica un respaldo JSON.',
      ]
    : [
        'Se eliminarán asistencias, historial, importaciones, asignaciones y excepciones de horario.',
        'Trabajadores, usuarios, catálogo, secciones, configuraciones y auditoría se conservan.',
        'Antes de eliminar se genera y verifica un respaldo JSON.',
      ];

  return {
    mode,
    confirmationPhrase: CONFIRMATION[mode],
    deleteTables,
    preserveTables: preserved,
    totalToDelete: deleteTables.reduce((sum, t) => sum + t.count, 0),
    warnings,
  };
};

const writeVerifiedBackup = (payload: Awaited<ReturnType<typeof buildBackupPayload>>, config: AppConfig, mode: ResetMode): string => {
  const serialized = JSON.stringify(payload, null, 2);
  const backupDir = config.PGLITE_DATA_DIR
    ? resolve(config.PGLITE_DATA_DIR, '..', 'backups')
    : resolve(process.cwd(), 'backups');
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = join(backupDir, `controlpro-backup-${mode.toLowerCase()}-${stamp}.json`);
  writeFileSync(filePath, serialized, 'utf8');

  const reread = JSON.parse(readFileSync(filePath, 'utf8')) as { workers?: unknown; attendance?: unknown };
  if (!Array.isArray(reread.workers) || !Array.isArray(reread.attendance)) {
    throw new Error('El respaldo generado no pudo verificarse; no se eliminó ningún dato.');
  }
  return filePath;
};

const verifyAfterReset = async (db: DbExecutor, mode: ResetMode): Promise<void> => {
  for (const entry of RESET_TABLES) {
    if (mode === 'OPERATIONAL' && !entry.operational) continue;
    const remaining = await countRows(db, entry.table);
    if (remaining !== 0) {
      throw new Error(`Verificación posterior fallida: quedan ${remaining} registros en ${entry.label}.`);
    }
  }
  if (mode === 'FULL') {
    const remainingUsers = await countRows(db, appUsers);
    if (remainingUsers > 1) {
      throw new Error(`Verificación posterior fallida: quedan ${remainingUsers} cuentas de usuario.`);
    }
  }
};

export const registerResetRoutes = (app: FastifyInstance, db: AppDb, config: AppConfig): void => {
  app.get('/api/backup/reset-preview', { preHandler: requireRole('ADMIN') }, async () => ({
    generatedAt: new Date().toISOString(),
    operational: await buildPreview(db, 'OPERATIONAL'),
    full: await buildPreview(db, 'FULL'),
  }));

  app.post('/api/backup/reset', { preHandler: requireRole('ADMIN') }, async request => {
    const input = resetSchema.parse(request.body);
    if (input.confirmation !== CONFIRMATION[input.mode]) {
      throw badRequest(`La frase de confirmación no coincide. Escribe exactamente: ${CONFIRMATION[input.mode]}`);
    }
    const actor = request.user?.username ?? 'admin';

    return db.transaction(async tx => {
      const typedTx = tx as unknown as AppDb;
      const backup = await buildBackupPayload(typedTx);
      const backupPath = writeVerifiedBackup(backup, config, input.mode);

      const deleted: Record<string, number> = {};
      for (const entry of RESET_TABLES) {
        if (input.mode === 'OPERATIONAL' && !entry.operational) continue;
        deleted[entry.key] = await countRows(typedTx, entry.table);
        await tx.delete(entry.table);
      }

      let preservedAdmin: string | null = null;
      if (input.mode === 'FULL') {
        const adminRows = await tx
          .select({ id: appUsers.id, username: appUsers.username, role: appUsers.role, active: appUsers.active })
          .from(appUsers)
          .orderBy(asc(appUsers.createdAt));
        const keep =
          adminRows.find(a => a.role === 'ADMIN' && a.username === actor) ??
          adminRows.find(a => a.role === 'ADMIN') ??
          adminRows.find(a => a.active) ??
          adminRows[0];
        if (keep) {
          const removedUsers = await tx.delete(appUsers).where(ne(appUsers.id, keep.id)).returning({ id: appUsers.id });
          deleted.appUsers = removedUsers.length;
          preservedAdmin = keep.username;
        } else {
          deleted.appUsers = 0;
        }
        await ensureDefaultCatalog(typedTx);
        await ensureDefaultWorkSchedules(typedTx);
        await ensureOfficialChileanHolidays(typedTx, [new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1]);
      }

      await verifyAfterReset(typedTx, input.mode);

      await appendConfigAudit(typedTx, {
        entityType: 'BACKUP',
        entityId: `db-reset-${Date.now()}`,
        action: input.mode === 'FULL' ? 'RESET_FULL' : 'RESET_OPERATIONAL',
        newConfig: { mode: input.mode, deleted, backupPath },
        changedBy: actor,
        reason: input.reason ?? 'Limpieza administrativa de la base de datos',
      });

      return {
        mode: input.mode,
        backupPath,
        backup,
        deleted,
        preservedAdmin,
        audit: { changedBy: actor, action: input.mode === 'FULL' ? 'RESET_FULL' : 'RESET_OPERATIONAL' },
        requiresRestart: input.mode === 'FULL',
      };
    });
  });
};
