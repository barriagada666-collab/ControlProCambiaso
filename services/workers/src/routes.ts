import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  canAccessDepartment,
  departmentScope,
  isValidRut,
  normalizeRut,
  paginationMeta,
  requirePermission,
  toHttpError,
} from '@controlpro/platform';
import {
  CATALOG_SCHEMAS,
  catalogListSchema,
  toWorker,
  workerCreateSchema,
  workerListSchema,
  workerUpdateSchema,
  type CatalogKey,
  type WorkerRow,
} from './domain.js';
import { WorkersRepository } from './repository.js';

const idParamsSchema = z.object({ id: z.uuid() });

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    return toHttpError(error);
  }
};

const CATALOG_PATHS: Array<{ key: CatalogKey; path: string; label: string }> = [
  { key: 'departments', path: 'departments', label: 'departamentos' },
  { key: 'areas', path: 'areas', label: 'áreas' },
  { key: 'positions', path: 'positions', label: 'cargos' },
  { key: 'shifts', path: 'shifts', label: 'turnos' },
  { key: 'schedules', path: 'schedules', label: 'jornadas' },
];

export const registerWorkersRoutes = async (app: FastifyInstance): Promise<void> => {
  const repo = new WorkersRepository(app.db);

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
      userId: actor?.id ?? null,
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'workers',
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

  const workerInScope = async (request: FastifyRequest, id: string): Promise<WorkerRow> => {
    const worker = await repo.findWorker(id);
    if (!worker) throw new NotFoundError('Trabajador', id);
    if (!canAccessDepartment(request.user, worker.department_id)) {
      throw new ForbiddenError('El trabajador está fuera de su ámbito autorizado');
    }
    return worker;
  };

  // -------------------------------------------------------------------------
  // Organización y catálogos
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/workers/organization',
    {
      preHandler: requirePermission('workers:read'),
      schema: { tags: ['organización'], summary: 'Catálogos de organización activos' },
    },
    async () => repo.organization(),
  );

  for (const catalog of CATALOG_PATHS) {
    const schemas = CATALOG_SCHEMAS[catalog.key];
    const scoped = catalog.key === 'departments' || catalog.key === 'areas';

    app.get(
      `/api/v1/${catalog.path}`,
      {
        preHandler: requirePermission('workers:read'),
        schema: { tags: ['organización'], summary: `Listar ${catalog.label}` },
      },
      async (request) => {
        const query = catalogListSchema.parse(request.query);
        const scope = scoped ? departmentScope(request.user) : null;
        const result = await repo.listCatalog(catalog.key, {
          search: query.search,
          active: query.active === undefined ? undefined : query.active === 'true',
          departmentId: query.departmentId,
          page: query.page,
          pageSize: query.pageSize,
          scopeDepartmentIds: scope,
        });
        return { data: result.rows, pagination: paginationMeta(query, result.total) };
      },
    );

    app.post(
      `/api/v1/${catalog.path}`,
      {
        preHandler: requirePermission('catalogs:manage'),
        schema: { tags: ['organización'], summary: `Crear ${catalog.label}` },
      },
      async (request, reply) => {
        const actor = request.user;
        if (!actor) throw new UnauthorizedError();
        const input = schemas.create.parse(request.body) as Record<string, unknown>;
        if (scoped && input.departmentId && !canAccessDepartment(actor, String(input.departmentId))) {
          throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
        }
        const row = await guarded(() => repo.createCatalog(catalog.key, input, actor.id));
        await audit(request, `${catalog.key.toUpperCase()}_CREATE`, catalog.key, String(row.id), row);
        return reply.status(201).send(row);
      },
    );

    app.put(
      `/api/v1/${catalog.path}/:id`,
      {
        preHandler: requirePermission('catalogs:manage'),
        schema: { tags: ['organización'], summary: `Actualizar ${catalog.label}` },
      },
      async (request) => {
        const actor = request.user;
        if (!actor) throw new UnauthorizedError();
        const { id } = idParamsSchema.parse(request.params);
        const before = await repo.getCatalog(catalog.key, id);
        if (!before) throw new NotFoundError('Registro', id);
        if (scoped && before.departmentId && !canAccessDepartment(actor, String(before.departmentId))) {
          throw new ForbiddenError('Registro fuera de su ámbito autorizado');
        }
        const input = schemas.update.parse(request.body) as Record<string, unknown>;
        if (scoped && input.departmentId && !canAccessDepartment(actor, String(input.departmentId))) {
          throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
        }
        const row = await guarded(() => repo.updateCatalog(catalog.key, id, input, actor.id));
        await audit(request, `${catalog.key.toUpperCase()}_UPDATE`, catalog.key, id, row, before);
        return row;
      },
    );

    app.delete(
      `/api/v1/${catalog.path}/:id`,
      {
        preHandler: requirePermission('catalogs:manage'),
        schema: { tags: ['organización'], summary: `Desactivar ${catalog.label}` },
      },
      async (request) => {
        const actor = request.user;
        if (!actor) throw new UnauthorizedError();
        const { id } = idParamsSchema.parse(request.params);
        const row = await guarded(() => repo.deactivateCatalog(catalog.key, id, actor.id));
        await audit(request, `${catalog.key.toUpperCase()}_DEACTIVATE`, catalog.key, id, row);
        return row;
      },
    );
  }

  // -------------------------------------------------------------------------
  // Trabajadores
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/workers',
    {
      preHandler: requirePermission('workers:read'),
      schema: { tags: ['trabajadores'], summary: 'Listar trabajadores' },
    },
    async (request) => {
      const query = workerListSchema.parse(request.query);
      const result = await repo.listWorkers({
        search: query.search,
        departmentId: query.departmentId,
        areaId: query.areaId,
        active: query.active === undefined ? undefined : query.active === 'true',
        laborStatus: query.laborStatus,
        page: query.page,
        pageSize: query.pageSize,
        scopeDepartmentIds: departmentScope(request.user),
      });
      return { data: result.rows.map(toWorker), pagination: paginationMeta(query, result.total) };
    },
  );

  app.get(
    '/api/v1/workers/:id',
    {
      preHandler: requirePermission('workers:read'),
      schema: { tags: ['trabajadores'], summary: 'Obtener trabajador' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      return toWorker(await workerInScope(request, id));
    },
  );

  app.get(
    '/api/v1/workers/:id/history',
    {
      preHandler: requirePermission('workers:read'),
      schema: { tags: ['trabajadores'], summary: 'Historial de cambios del trabajador' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      await workerInScope(request, id);
      return { data: await repo.workerHistory(id) };
    },
  );

  app.post(
    '/api/v1/workers',
    {
      preHandler: requirePermission('workers:write'),
      schema: { tags: ['trabajadores'], summary: 'Crear trabajador' },
    },
    async (request, reply) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const input = workerCreateSchema.parse(request.body);
      if (!isValidRut(input.rut)) throw new ValidationError('RUT inválido (dígito verificador)');
      if (!canAccessDepartment(actor, input.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      const rut = normalizeRut(input.rut);
      await repo.assertRutAvailable(rut);
      const worker = await guarded(() => repo.createWorker({ ...input, rut }, actor.id));
      await audit(request, 'WORKER_CREATE', 'workers', worker.id, toWorker(worker));
      return reply.status(201).send(toWorker(worker));
    },
  );

  app.put(
    '/api/v1/workers/:id',
    {
      preHandler: requirePermission('workers:write'),
      schema: { tags: ['trabajadores'], summary: 'Actualizar trabajador' },
    },
    async (request) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      const before = await workerInScope(request, id);
      const input = workerUpdateSchema.parse(request.body);
      if (!canAccessDepartment(actor, input.departmentId)) {
        throw new ForbiddenError('Departamento fuera de su ámbito autorizado');
      }
      const worker = await guarded(() => repo.updateWorker(id, input, actor.id));
      await audit(request, 'WORKER_UPDATE', 'workers', id, toWorker(worker), toWorker(before));
      return toWorker(worker);
    },
  );

  app.delete(
    '/api/v1/workers/:id',
    {
      preHandler: requirePermission('workers:write'),
      schema: { tags: ['trabajadores'], summary: 'Dar de baja al trabajador (baja lógica)' },
    },
    async (request) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      const before = await workerInScope(request, id);
      const worker = await guarded(() => repo.deactivateWorker(id, actor.id));
      await audit(request, 'WORKER_DEACTIVATE', 'workers', id, toWorker(worker), toWorker(before));
      return toWorker(worker);
    },
  );

  app.post(
    '/api/v1/workers/:id/reactivate',
    {
      preHandler: requirePermission('workers:write'),
      schema: { tags: ['trabajadores'], summary: 'Reactivar trabajador' },
    },
    async (request) => {
      const actor = request.user;
      if (!actor) throw new UnauthorizedError();
      const { id } = idParamsSchema.parse(request.params);
      const before = await workerInScope(request, id);
      const worker = await guarded(() => repo.reactivateWorker(id, actor.id));
      await audit(request, 'WORKER_REACTIVATE', 'workers', id, toWorker(worker), toWorker(before));
      return toWorker(worker);
    },
  );

  // -------------------------------------------------------------------------
  // API interna (solo entre microservicios, token interno)
  // -------------------------------------------------------------------------
  app.get('/internal/workers/:id', async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const worker = await repo.findWorker(id);
    if (!worker) throw new NotFoundError('Trabajador', id);
    return toWorker(worker);
  });

  app.get('/internal/workers/by-rut/:rut', async (request) => {
    const { rut } = z.object({ rut: z.string().min(8).max(14) }).parse(request.params);
    const worker = await repo.findWorkerByRut(normalizeRut(rut));
    if (!worker) throw new NotFoundError('Trabajador con RUT', rut);
    return toWorker(worker);
  });

  app.get('/internal/organization', async () => repo.organization());
};
