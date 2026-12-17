import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../../db/client.js';
import {
  chileanHolidays,
  configurationAuditLogs,
  scheduleExceptions,
  sectionSchedules,
  sectionShiftConfigs,
  sections,
  workerAssignments,
  workSchedules,
} from '../../db/schema.js';
import {
  calculateScheduleDuration,
  detectMatrixContradictions,
  getInitialSectionSchedulePreset,
  type RotatingShiftCode,
} from '../../domain/scheduleEngine.js';
import { requireRole } from '../../plugins/auth.js';
import { badRequest, notFound } from '../../plugins/errors.js';
import {
  appendConfigAudit,
  ensureAllSectionSchedules,
  ensureDefaultWorkSchedules,
  ensureOfficialChileanHolidays,
  formatAssignmentRow,
  formatAuditRow,
  formatExceptionRow,
  formatHolidayRow,
  formatSectionScheduleRow,
  formatShiftConfigRow,
  formatWorkScheduleRow,
  getPlanningBootstrap,
  upsertWorkerAssignmentTx,
} from './repository.js';
import {
  createExceptionSchema,
  createWorkerAssignmentSchema,
  rotatingShiftCodeSchema,
  saveSectionScheduleSchema,
  scheduleCodeSchema,
  syncHolidaysSchema,
  updateWorkScheduleSchema,
  upsertCustomHolidaySchema,
  upsertSectionShiftSchema,
} from './schemas.js';

const uuidParamsSchema = z.object({ id: z.string().uuid('Id inválido.') });
const workerUuidParamsSchema = z.object({ workerId: z.string().uuid('Id de trabajador inválido.') });
const holidayQuerySchema = z.object({
  year: z.coerce.number().int().min(1900).max(2050).optional(),
}).strict();

const safeDecodeParam = (raw: string): string => {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    throw badRequest('Parámetro de ruta URL malformado.');
  }
};

export const registerScheduleRoutes = (app: FastifyInstance, db: AppDb): void => {
  app.get('/api/planning/bootstrap', async request => {
    const canSeeAudit = request.user?.role === 'ADMIN' || request.user?.role === 'SUPERVISOR';
    return getPlanningBootstrap(db, canSeeAudit);
  });

  app.get('/api/planning/audit', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async () => {
    const rows = await db
      .select()
      .from(configurationAuditLogs)
      .orderBy(desc(configurationAuditLogs.changedAt))
      .limit(250);
    return rows.map(formatAuditRow);
  });

  /** Actualizar jornada laboral global (MANANA, TARDE, NOCHE). Solo ADMIN. */
  app.put('/api/planning/work-schedules/:code', { preHandler: requireRole('ADMIN') }, async request => {
    const code = scheduleCodeSchema.parse((request.params as { code: string }).code.toUpperCase());
    const input = updateWorkScheduleSchema.parse(request.body);
    await ensureDefaultWorkSchedules(db);

    const { durationMinutes, crossesMidnight } = calculateScheduleDuration(input.startTime, input.endTime);

    const updated = await db.transaction(async tx => {
      const [prev] = await tx.select().from(workSchedules).where(eq(workSchedules.code, code)).limit(1);
      if (!prev) throw notFound('Jornada no encontrada.');

      const [saved] = await tx
        .update(workSchedules)
        .set({
          startTime: input.startTime,
          endTime: input.endTime,
          durationMinutes,
          crossesMidnight,
          enabled: input.enabled,
          color: input.color,
          validFrom: input.validFrom ?? null,
          validTo: input.validTo ?? null,
          updatedAt: new Date(),
          updatedBy: request.user?.username ?? 'admin',
        })
        .where(eq(workSchedules.code, code))
        .returning();

      await appendConfigAudit(tx, {
        entityType: 'WORK_SCHEDULE',
        entityId: code,
        action: 'UPDATE',
        previousConfig: formatWorkScheduleRow(prev),
        newConfig: formatWorkScheduleRow(saved),
        reason: input.reason ?? 'Actualización de jornada laboral',
        changedBy: request.user?.username ?? null,
      });

      return formatWorkScheduleRow(saved);
    });

    return updated;
  });

  /** Guardar configuración semanal de días/jornadas y política de feriados de una sección (independiente). */
  app.put('/api/planning/sections/:sectionName', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const rawName = safeDecodeParam((request.params as { sectionName: string }).sectionName);
    const input = saveSectionScheduleSchema.parse(request.body);

    const saved = await db.transaction(async tx => {
      await ensureAllSectionSchedules(tx);
      const [sec] = await tx.select().from(sections).where(sql`lower(${sections.name}) = lower(${rawName})`).limit(1);
      if (!sec) throw notFound(`Sección "${rawName}" no encontrada.`);

      const [prev] = await tx.select().from(sectionSchedules).where(eq(sectionSchedules.sectionName, sec.name)).limit(1);
      const payload = {
        weeklyMatrix: JSON.stringify(input.weeklyMatrix),
        holidayPolicy: JSON.stringify(input.holidayPolicy),
        validFrom: input.validFrom ?? null,
        validTo: input.validTo ?? null,
        active: input.active,
        notes: input.notes?.trim() || null,
        updatedAt: new Date(),
        updatedBy: request.user?.username ?? 'admin',
      };

      const row = prev
        ? (
            await tx
              .update(sectionSchedules)
              .set(payload)
              .where(eq(sectionSchedules.id, prev.id))
              .returning()
          )[0]
        : (
            await tx
              .insert(sectionSchedules)
              .values({ sectionName: sec.name, ...payload })
              .returning()
          )[0];

      const warnings = detectMatrixContradictions(input.weeklyMatrix);
      await appendConfigAudit(tx, {
        entityType: 'SECTION_SCHEDULE',
        entityId: sec.name,
        sectionName: sec.name,
        action: prev ? 'UPDATE' : 'CREATE',
        previousConfig: prev ? formatSectionScheduleRow(prev) : null,
        newConfig: formatSectionScheduleRow(row),
        reason: input.reason ?? 'Configuración semanal de sección',
        changedBy: request.user?.username ?? null,
      });

      return { schedule: formatSectionScheduleRow(row), warnings };
    });

    return saved;
  });

  /** Copiar configuración desde otra sección manteniendo independencia tras el guardado. */
  app.post('/api/planning/sections/:targetSection/copy-from/:sourceSection', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const params = request.params as { targetSection: string; sourceSection: string };
    const targetName = safeDecodeParam(params.targetSection);
    const sourceName = safeDecodeParam(params.sourceSection);
    if (targetName.toLowerCase() === sourceName.toLowerCase()) {
      throw badRequest('La sección de origen y destino deben ser distintas.');
    }

    return db.transaction(async tx => {
      await ensureAllSectionSchedules(tx);
      const [targetSec] = await tx.select().from(sections).where(sql`lower(${sections.name}) = lower(${targetName})`).limit(1);
      const [sourceSec] = await tx.select().from(sections).where(sql`lower(${sections.name}) = lower(${sourceName})`).limit(1);
      if (!targetSec || !sourceSec) throw notFound('Sección de origen o destino no encontrada.');

      const [sourceSched] = await tx.select().from(sectionSchedules).where(eq(sectionSchedules.sectionName, sourceSec.name)).limit(1);
      const preset = sourceSched ? formatSectionScheduleRow(sourceSched) : getInitialSectionSchedulePreset(sourceSec.name);

      const [prevTarget] = await tx.select().from(sectionSchedules).where(eq(sectionSchedules.sectionName, targetSec.name)).limit(1);
      const payload = {
        weeklyMatrix: JSON.stringify(preset.weeklyMatrix),
        holidayPolicy: JSON.stringify(preset.holidayPolicy),
        active: true,
        notes: `Copiada inicialmente desde ${sourceSec.name} (edición independiente)`,
        updatedAt: new Date(),
        updatedBy: request.user?.username ?? 'admin',
      };

      const savedRow = prevTarget
        ? (await tx.update(sectionSchedules).set(payload).where(eq(sectionSchedules.id, prevTarget.id)).returning())[0]
        : (await tx.insert(sectionSchedules).values({ sectionName: targetSec.name, ...payload }).returning())[0];

      await appendConfigAudit(tx, {
        entityType: 'SECTION_SCHEDULE',
        entityId: targetSec.name,
        sectionName: targetSec.name,
        action: 'COPY',
        previousConfig: prevTarget ? formatSectionScheduleRow(prevTarget) : null,
        newConfig: formatSectionScheduleRow(savedRow),
        reason: `Copia independiente desde ${sourceSec.name}`,
        changedBy: request.user?.username ?? null,
      });

      return formatSectionScheduleRow(savedRow);
    });
  });

  /** Configurar Turno A, B, C o D independiente por sección (RECHAZA TOD). */
  app.put('/api/planning/shifts/:sectionName/:shiftCode', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const params = request.params as { sectionName: string; shiftCode: string };
    const rawName = safeDecodeParam(params.sectionName);
    const shiftCode = rotatingShiftCodeSchema.parse(params.shiftCode) as RotatingShiftCode;
    const input = upsertSectionShiftSchema.parse(request.body);

    return db.transaction(async tx => {
      const [sec] = await tx.select().from(sections).where(sql`lower(${sections.name}) = lower(${rawName})`).limit(1);
      if (!sec) throw notFound(`Sección "${rawName}" no encontrada.`);

      const [prev] = await tx
        .select()
        .from(sectionShiftConfigs)
        .where(and(eq(sectionShiftConfigs.sectionName, sec.name), eq(sectionShiftConfigs.shiftCode, shiftCode)))
        .limit(1);

      const values = {
        sectionName: sec.name,
        shiftCode,
        name: input.name?.trim() || `Turno ${shiftCode}`,
        workingDays: JSON.stringify([...new Set(input.workingDays)]),
        restDays: JSON.stringify([...new Set(input.restDays)]),
        allowedSchedules: JSON.stringify([...new Set(input.allowedSchedules)]),
        rotationCycle: JSON.stringify(input.rotationCycle),
        validFrom: input.validFrom ?? null,
        validTo: input.validTo ?? null,
        active: input.active,
        notes: input.notes?.trim() || null,
        updatedAt: new Date(),
        updatedBy: request.user?.username ?? 'admin',
      };

      const saved = prev
        ? (await tx.update(sectionShiftConfigs).set(values).where(eq(sectionShiftConfigs.id, prev.id)).returning())[0]
        : (await tx.insert(sectionShiftConfigs).values(values).returning())[0];

      await appendConfigAudit(tx, {
        entityType: 'ROTATING_SHIFT',
        entityId: `${sec.name}:${shiftCode}`,
        sectionName: sec.name,
        action: prev ? 'UPDATE' : 'CREATE',
        previousConfig: prev ? formatShiftConfigRow(prev) : null,
        newConfig: formatShiftConfigRow(saved),
        reason: input.reason ?? `Configuración Turno ${shiftCode}`,
        changedBy: request.user?.username ?? null,
      });

      return formatShiftConfigRow(saved);
    });
  });

  /** Listar o sincronizar feriados oficiales de Chile por año. */
  app.get('/api/planning/holidays', async request => {
    const { year } = holidayQuerySchema.parse(request.query ?? {});
    if (year !== undefined) {
      await ensureOfficialChileanHolidays(db, [year]);
      const rows = await db
        .select()
        .from(chileanHolidays)
        .where(eq(chileanHolidays.year, year))
        .orderBy(asc(chileanHolidays.dateKey));
      return rows.map(formatHolidayRow);
    }
    const rows = await db.select().from(chileanHolidays).orderBy(asc(chileanHolidays.dateKey));
    return rows.map(formatHolidayRow);
  });

  app.post('/api/planning/holidays/sync', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const { year } = syncHolidaysSchema.parse(request.body);
    return db.transaction(async tx => {
      const added = await ensureOfficialChileanHolidays(tx, [year]);
      const rows = await tx
        .select()
        .from(chileanHolidays)
        .where(eq(chileanHolidays.year, year))
        .orderBy(asc(chileanHolidays.dateKey));

      await appendConfigAudit(tx, {
        entityType: 'CHILEAN_HOLIDAYS',
        entityId: String(year),
        action: 'SYNC',
        newConfig: { year, added, total: rows.length },
        reason: `Actualización de calendario oficial de Chile ${year}`,
        changedBy: request.user?.username ?? null,
      });

      return { year, added, holidays: rows.map(formatHolidayRow) };
    });
  });

  app.post('/api/planning/holidays', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const input = upsertCustomHolidaySchema.parse(request.body);
    const year = Number(input.dateKey.slice(0, 4));
    const created = await db.transaction(async tx => {
      const [row] = await tx
        .insert(chileanHolidays)
        .values({
          dateKey: input.dateKey,
          year,
          name: input.name,
          holidayType: input.holidayType,
          territorialScope: input.territorialScope,
          irrenunciable: input.irrenunciable || input.holidayType === 'IRRENUNCIABLE',
          movable: input.movable,
          source: input.source,
          sourceUpdatedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();
      if (!row) throw badRequest('Ese feriado ya existe para la misma fecha y alcance territorial.');

      await appendConfigAudit(tx, {
        entityType: 'CHILEAN_HOLIDAY',
        entityId: row.id,
        action: 'CREATE',
        newConfig: formatHolidayRow(row),
        reason: `Registro de feriado oficial (${input.source})`,
        changedBy: request.user?.username ?? null,
      });
      return row;
    });

    return reply.code(201).send(formatHolidayRow(created));
  });

  app.delete('/api/planning/holidays/:id', { preHandler: requireRole('ADMIN') }, async (request, reply) => {
    const { id } = uuidParamsSchema.parse(request.params);
    await db.transaction(async tx => {
      const [deleted] = await tx.delete(chileanHolidays).where(eq(chileanHolidays.id, id)).returning();
      if (!deleted) throw notFound('Feriado no encontrado.');
      await appendConfigAudit(tx, {
        entityType: 'CHILEAN_HOLIDAY',
        entityId: id,
        action: 'DELETE',
        previousConfig: formatHolidayRow(deleted),
        changedBy: request.user?.username ?? null,
      });
    });
    return reply.code(204).send();
  });

  /** Excepciones por fecha (sección o trabajador individual, con validación legal en irrenunciables). */
  app.get('/api/planning/exceptions', async () => {
    const rows = await db.select().from(scheduleExceptions).orderBy(desc(scheduleExceptions.dateKey));
    return rows.map(formatExceptionRow);
  });

  app.post('/api/planning/exceptions', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const input = createExceptionSchema.parse(request.body);
    const year = Number(input.dateKey.slice(0, 4));
    const created = await db.transaction(async tx => {
      await ensureOfficialChileanHolidays(tx, [year]);

      const holidayRows = await tx.select().from(chileanHolidays).where(eq(chileanHolidays.dateKey, input.dateKey));
      const irrenunciableHoliday = holidayRows.find(h => h.irrenunciable);

      if (irrenunciableHoliday && input.workStatus === 'WORKS' && !input.legalWarningAck) {
        throw badRequest(
          `Alerta legal (Ley N° 19.973): "${irrenunciableHoliday.name}" es feriado obligatorio e irrenunciable. Confirma explícitamente la advertencia legal de actividad exceptuada (Art. 38 Código del Trabajo) antes de autorizar.`
        );
      }
      if (irrenunciableHoliday && input.workStatus === 'WORKS' && request.user?.role !== 'ADMIN') {
        throw badRequest('Solo un Administrador puede autorizar excepciones laborales sobre feriados irrenunciables.');
      }

      const [row] = await tx
        .insert(scheduleExceptions)
        .values({
          dateKey: input.dateKey,
          scope: input.scope,
          sectionName: input.scope === 'SECTION' ? input.sectionName?.trim() : null,
          workerId: input.scope === 'WORKER' ? input.workerId : null,
          workStatus: input.workStatus,
          allowedSchedules: JSON.stringify(input.allowedSchedules),
          shiftCode: (input.shiftCode as RotatingShiftCode | null | undefined) ?? null,
          reason: input.reason,
          legalWarningAck: input.legalWarningAck,
          authorizedBy: request.user?.username ?? 'admin',
          validFrom: input.validFrom ?? null,
          validTo: input.validTo ?? null,
        })
        .returning();

      await appendConfigAudit(tx, {
        entityType: 'SCHEDULE_EXCEPTION',
        entityId: row.id,
        sectionName: row.sectionName,
        action: 'CREATE',
        newConfig: formatExceptionRow(row),
        reason: input.reason,
        changedBy: request.user?.username ?? null,
      });

      return row;
    });

    return reply.code(201).send(formatExceptionRow(created));
  });

  app.delete('/api/planning/exceptions/:id', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { id } = uuidParamsSchema.parse(request.params);
    await db.transaction(async tx => {
      const [existing] = await tx.select().from(scheduleExceptions).where(eq(scheduleExceptions.id, id)).limit(1);
      if (!existing) throw notFound('Excepción no encontrada.');

      if (existing.workStatus === 'WORKS' && request.user?.role !== 'ADMIN') {
        const holidays = await tx
          .select()
          .from(chileanHolidays)
          .where(eq(chileanHolidays.dateKey, existing.dateKey));
        if (holidays.some(h => h.irrenunciable)) {
          throw badRequest('Solo un Administrador puede revocar excepciones de feriados irrenunciables.');
        }
      }

      const [deleted] = await tx.delete(scheduleExceptions).where(eq(scheduleExceptions.id, id)).returning();
      if (!deleted) throw notFound('Excepción no encontrada.');
      await appendConfigAudit(tx, {
        entityType: 'SCHEDULE_EXCEPTION',
        entityId: id,
        sectionName: deleted.sectionName,
        action: 'DELETE',
        previousConfig: formatExceptionRow(deleted),
        changedBy: request.user?.username ?? null,
      });
    });
    return reply.code(204).send();
  });

  /** Asignaciones individuales de jornada, turno A/B/C/D y vigencia con historial por trabajador. */
  app.get('/api/planning/workers/:workerId/assignments', async request => {
    const { workerId } = workerUuidParamsSchema.parse(request.params);
    const rows = await db
      .select()
      .from(workerAssignments)
      .where(eq(workerAssignments.workerId, workerId))
      .orderBy(desc(workerAssignments.validFrom), desc(workerAssignments.createdAt));
    return rows.map(formatAssignmentRow);
  });

  app.post('/api/planning/workers/:workerId/assignments', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async (request, reply) => {
    const { workerId } = workerUuidParamsSchema.parse(request.params);
    const input = createWorkerAssignmentSchema.parse(request.body);
    if (input.isException && request.user?.role !== 'ADMIN') {
      throw badRequest('Solo el rol Administrador puede autorizar excepciones individuales sobre la programación de sección.');
    }

    const created = await db.transaction(tx =>
      upsertWorkerAssignmentTx(tx, {
        workerId,
        sectionName: input.sectionName,
        shiftCode: (input.shiftCode as RotatingShiftCode | null | undefined) ?? null,
        scheduleCode: input.scheduleCode,
        workingDays: input.workingDays,
        restDays: input.restDays,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
        isException: input.isException,
        reason: input.reason,
        actor: request.user?.username,
      })
    );
    if (!created) throw notFound('Trabajador no encontrado.');
    return reply.code(201).send(created);
  });
};
