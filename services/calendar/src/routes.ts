import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  canAccessDepartment,
  departmentScope,
  requirePermission,
  toHttpError,
  type AuthUser,
} from '@controlpro/platform';
import {
  assignmentCreateSchema,
  assignmentListSchema,
  calendarRangeSchema,
  ganttQuerySchema,
  holidaySchema,
  shiftCreateSchema,
  shiftUpdateSchema,
} from './domain.js';
import { buildGantt, type GanttSources } from './gantt.js';
import { CalendarRepository } from './repository.js';

const idParamsSchema = z.object({ id: z.uuid() });

export interface CalendarDeps {
  gantt: GanttSources;
}

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    return toHttpError(error);
  }
};

const actorId = (user: AuthUser | null): string | null => {
  if (!user) return null;
  return z.uuid().safeParse(user.id).success ? user.id : null;
};

const assertRange = (from: string, to: string): void => {
  if (from > to) throw new ValidationError('El rango de fechas está invertido');
};

export const registerCalendarRoutes = async (
  app: FastifyInstance,
  deps: CalendarDeps,
): Promise<void> => {
  const repo = new CalendarRepository(app.db);

  const audit = async (
    request: FastifyRequest,
    action: string,
    entity: string,
    entityId: string | null,
    after: unknown,
    before: unknown = null,
  ): Promise<void> => {
    const actor = request.user;
    await app.audit.record({
      userId: actorId(actor),
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'calendar',
      action,
      entity,
      entityId,
      before,
      after,
      result: 'OK',
      correlationId: request.correlationId,
      ip: request.ip,
    });
  };

  const ganttResponse = async (
    request: FastifyRequest,
    values: z.infer<typeof ganttQuerySchema>,
    scoped: boolean,
  ) => {
    assertRange(values.dateFrom, values.dateTo);
    if (values.departmentId && scoped && !canAccessDepartment(request.user, values.departmentId)) {
      throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
    }

    const scope = scoped ? departmentScope(request.user) : null;
    const departments: Array<string | undefined> = values.departmentId
      ? [values.departmentId]
      : scope === null
        ? [undefined]
        : scope;

    const attendance = [];
    const absences = [];
    for (const departmentId of departments) {
      const params = {
        dateFrom: values.dateFrom,
        dateTo: values.dateTo,
        workerId: values.workerId,
        departmentId,
      };
      attendance.push(...(await deps.gantt.fetchAttendance(params)));
      absences.push(...(await deps.gantt.fetchAbsences(params)));
    }

    const holidays = (await repo.holidays({
      dateFrom: values.dateFrom,
      dateTo: values.dateTo,
    })) as Array<{ date: string; name: string; kind: string }>;

    return {
      range: { dateFrom: values.dateFrom, dateTo: values.dateTo },
      holidays,
      rows: buildGantt({
        dateFrom: values.dateFrom,
        dateTo: values.dateTo,
        workerId: values.workerId,
        attendance,
        absences,
        holidays,
      }),
    };
  };

  // -------------------------------------------------------------------------
  // Turnos y horarios
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/calendar/shifts',
    {
      preHandler: requirePermission('calendar:read'),
      schema: { tags: ['calendario'], summary: 'Listar turnos' },
    },
    async () => ({ data: await repo.shifts() }),
  );

  app.post(
    '/api/v1/calendar/shifts',
    {
      preHandler: requirePermission('catalogs:manage'),
      schema: { tags: ['calendario'], summary: 'Crear turno' },
    },
    async (request, reply) => {
      const input = shiftCreateSchema.parse(request.body);
      const shift = await guarded(() => repo.createShift(input));
      await audit(request, 'SHIFT_CREATE', 'shifts', String(shift.id), shift);
      return reply.status(201).send(shift);
    },
  );

  app.put(
    '/api/v1/calendar/shifts/:id',
    {
      preHandler: requirePermission('catalogs:manage'),
      schema: { tags: ['calendario'], summary: 'Actualizar turno' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = shiftUpdateSchema.parse(request.body);
      const shift = await guarded(() => repo.updateShift(id, input));
      if (!shift) throw new NotFoundError('Turno', id);
      await audit(request, 'SHIFT_UPDATE', 'shifts', id, shift);
      return shift;
    },
  );

  app.get(
    '/api/v1/calendar/assignments',
    {
      preHandler: requirePermission('calendar:read'),
      schema: { tags: ['calendario'], summary: 'Listar asignaciones de turno' },
    },
    async (request) => {
      const query = assignmentListSchema.parse(request.query);
      if (query.departmentId && !canAccessDepartment(request.user, query.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      return { data: await repo.assignments(query) };
    },
  );

  app.post(
    '/api/v1/calendar/shifts/:id/assignments',
    {
      preHandler: requirePermission('catalogs:manage'),
      schema: { tags: ['calendario'], summary: 'Asignar turno a trabajador' },
    },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = assignmentCreateSchema.parse(request.body);
      const assignment = await guarded(() => repo.assign(id, input));
      await audit(request, 'SHIFT_ASSIGN', 'shift_assignments', String(assignment.id), assignment);
      return reply.status(201).send(assignment);
    },
  );

  // -------------------------------------------------------------------------
  // Feriados y días del calendario
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/calendar/holidays',
    {
      preHandler: requirePermission('calendar:read'),
      schema: { tags: ['calendario'], summary: 'Listar feriados' },
    },
    async (request) => {
      const query = calendarRangeSchema.partial().parse(request.query);
      return { data: await repo.holidays(query) };
    },
  );

  app.post(
    '/api/v1/calendar/holidays',
    {
      preHandler: requirePermission('catalogs:manage'),
      schema: { tags: ['calendario'], summary: 'Crear o actualizar feriado' },
    },
    async (request, reply) => {
      const input = holidaySchema.parse(request.body);
      const holiday = await repo.upsertHoliday(input);
      await audit(request, 'HOLIDAY_UPSERT', 'holidays', String(holiday.id), holiday);
      return reply.status(201).send(holiday);
    },
  );

  app.delete(
    '/api/v1/calendar/holidays/:id',
    {
      preHandler: requirePermission('catalogs:manage'),
      schema: { tags: ['calendario'], summary: 'Eliminar feriado' },
    },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      if (!(await repo.deleteHoliday(id))) throw new NotFoundError('Feriado', id);
      await audit(request, 'HOLIDAY_DELETE', 'holidays', id, null);
      return reply.status(204).send();
    },
  );

  app.get(
    '/api/v1/calendar/days',
    {
      preHandler: requirePermission('calendar:read'),
      schema: { tags: ['calendario'], summary: 'Días del calendario con feriados y fin de semana' },
    },
    async (request) => {
      const query = calendarRangeSchema.parse(request.query);
      assertRange(query.dateFrom, query.dateTo);
      return { data: await repo.days(query) };
    },
  );

  // -------------------------------------------------------------------------
  // Carta Gantt
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/calendar/gantt',
    {
      preHandler: requirePermission('calendar:read'),
      schema: { tags: ['calendario'], summary: 'Carta Gantt de asistencia y ausencias' },
    },
    async (request) => ganttResponse(request, ganttQuerySchema.parse(request.query), true),
  );

  // -------------------------------------------------------------------------
  // API interna
  // -------------------------------------------------------------------------
  app.get('/internal/calendar/holidays', async (request) => {
    const query = calendarRangeSchema.partial().parse(request.query);
    return { data: await repo.holidays(query) };
  });

  app.get('/internal/calendar/days', async (request) => {
    const query = calendarRangeSchema.parse(request.query);
    assertRange(query.dateFrom, query.dateTo);
    return { data: await repo.days(query) };
  });

  app.get('/internal/calendar/gantt', async (request) =>
    ganttResponse(request, ganttQuerySchema.parse(request.query), false),
  );
};
