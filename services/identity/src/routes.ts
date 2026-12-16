import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ForbiddenError,
  HttpError,
  NotFoundError,
  RemoteServiceError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
  hashPassword,
  isRole,
  paginationMeta,
  requirePermission,
  signAccessToken,
  toHttpError,
  verifyPassword,
  type AuthUser,
  type Role,
  type ServiceClient,
} from '@controlpro/platform';
import {
  changePasswordSchema,
  createUserSchema,
  idParamsSchema,
  listUsersSchema,
  loginSchema,
  refreshSchema,
  resetPasswordSchema,
  roleParamsSchema,
  rolePermissionsSchema,
  toPublicUser,
  updateUserSchema,
  type PublicUser,
  type UserRow,
} from './domain.js';
import { IdentityRepository } from './repository.js';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const userAgentOf = (request: FastifyRequest): string | null => {
  const value = request.headers['user-agent'];
  return typeof value === 'string' ? value.slice(0, 300) : null;
};

const actorOf = (request: FastifyRequest): AuthUser => {
  if (!request.user) throw new UnauthorizedError();
  return request.user;
};

const isLocked = (user: UserRow): boolean =>
  user.locked_until !== null && new Date(user.locked_until).getTime() > Date.now();

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    return toHttpError(error);
  }
};

export interface IdentityDeps {
  workers?: ServiceClient;
}

export interface SessionResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
  user: PublicUser;
  permissions: string[];
}

export const registerIdentityRoutes = async (
  app: FastifyInstance,
  deps: IdentityDeps = {},
): Promise<void> => {
  const repo = new IdentityRepository(app.db);
  const config = app.config;
  const dummyHash = await hashPassword(randomUUID());

  const audit = async (
    request: FastifyRequest,
    action: string,
    entityId: string | null,
    after: unknown,
    before: unknown = null,
    result: 'OK' | 'ERROR' = 'OK',
  ): Promise<void> => {
    const actor = request.user;
    await app.audit.record({
      userId: actor?.id ?? null,
      username: actor?.username ?? 'sistema',
      role: actor?.role ?? 'SERVICE',
      module: 'identity',
      action,
      entity: 'users',
      entityId,
      before,
      after,
      result,
      correlationId: request.correlationId,
      ip: request.ip,
    });
  };

  const issueSession = async (user: UserRow, request: FastifyRequest): Promise<SessionResponse> => {
    const permissions = await repo.permissionsForRole(user.role_code);
    const accessToken = await signAccessToken(
      {
        sub: user.id,
        username: user.username,
        role: user.role_code,
        permissions,
        departmentIds: user.department_ids,
      },
      config.jwtSecret,
      { expiresIn: config.jwtExpiresIn, issuer: config.jwtIssuer },
    );
    const refreshToken = randomBytes(48).toString('base64url');
    await repo.createRefreshToken({
      id: randomUUID(),
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
      userAgent: userAgentOf(request),
    });
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: config.jwtExpiresIn,
      user: toPublicUser(user),
      permissions,
    };
  };

  const assertWorkerExists = async (workerId: string | null | undefined): Promise<void> => {
    if (!workerId) return;
    if (!deps.workers) throw new ServiceUnavailableError('workers');
    try {
      await deps.workers.get(`/internal/workers/${workerId}`);
    } catch (error) {
      if (error instanceof RemoteServiceError && error.status === 404) {
        throw new ValidationError('El trabajador indicado no existe');
      }
      throw new ServiceUnavailableError('workers', error);
    }
  };

  // -------------------------------------------------------------------------
  // Autenticación
  // -------------------------------------------------------------------------
  app.post(
    '/api/v1/auth/login',
    {
      schema: {
        tags: ['auth'],
        summary: 'Iniciar sesión y emitir tokens',
        body: {
          type: 'object',
          required: ['username', 'password'],
          properties: {
            username: { type: 'string', description: 'Nombre de usuario' },
            password: { type: 'string', description: 'Contraseña' },
          },
        },
      },
    },
    async (request) => {
      const input = loginSchema.parse(request.body);
      const user = await repo.findByUsername(input.username);
      if (!user) {
        await verifyPassword(input.password, dummyHash);
        throw new UnauthorizedError('Usuario o contraseña incorrectos');
      }
      if (!user.active) {
        await verifyPassword(input.password, user.password_hash);
        throw new UnauthorizedError('Usuario o contraseña incorrectos');
      }
      if (isLocked(user)) {
        throw new HttpError(423, 'ACCOUNT_LOCKED', 'Cuenta bloqueada temporalmente por intentos fallidos');
      }
      const valid = await verifyPassword(input.password, user.password_hash);
      const fresh = await repo.registerLogin({
        userId: user.id,
        username: user.username,
        success: valid,
        ip: request.ip,
        userAgent: userAgentOf(request),
      });
      if (!valid) {
        if (fresh && isLocked(fresh)) {
          throw new HttpError(423, 'ACCOUNT_LOCKED', 'Cuenta bloqueada temporalmente por intentos fallidos');
        }
        throw new UnauthorizedError('Usuario o contraseña incorrectos');
      }
      const session = await issueSession(fresh ?? user, request);
      await app.audit.record({
        userId: user.id,
        username: user.username,
        role: user.role_code,
        module: 'identity',
        action: 'LOGIN',
        entity: 'users',
        entityId: user.id,
        after: { username: user.username },
        result: 'OK',
        correlationId: request.correlationId,
        ip: request.ip,
      });
      return session;
    },
  );

  app.post(
    '/api/v1/auth/refresh',
    {
      schema: {
        tags: ['auth'],
        summary: 'Renovar tokens (rotación de refresh token)',
        body: {
          type: 'object',
          required: ['refreshToken'],
          properties: { refreshToken: { type: 'string', description: 'Refresh token vigente' } },
        },
      },
    },
    async (request) => {
      const { refreshToken } = refreshSchema.parse(request.body);
      const stored = await repo.findRefreshToken(sha256(refreshToken));
      if (!stored || stored.revoked_at !== null || new Date(stored.expires_at).getTime() <= Date.now()) {
        throw new UnauthorizedError('Sesión expirada o inválida');
      }
      const user = await repo.findById(stored.user_id);
      if (!user || !user.active) throw new UnauthorizedError('Usuario no disponible');
      await repo.revokeRefreshToken(stored.id);
      return issueSession(user, request);
    },
  );

  app.post(
    '/api/v1/auth/logout',
    { preHandler: requirePermission('auth:read'), schema: { tags: ['auth'], summary: 'Cerrar sesión' } },
    async (request) => {
      const actor = actorOf(request);
      await repo.revokeUserTokens(actor.id);
      await audit(request, 'LOGOUT', actor.id, null);
      return { message: 'Sesión cerrada' };
    },
  );

  app.get(
    '/api/v1/auth/me',
    { preHandler: requirePermission('auth:read'), schema: { tags: ['auth'], summary: 'Identidad actual' } },
    async (request) => {
      const actor = actorOf(request);
      const user = await repo.findById(actor.id);
      if (!user || !user.active) throw new UnauthorizedError();
      return { user: toPublicUser(user), permissions: await repo.permissionsForRole(user.role_code) };
    },
  );

  app.post(
    '/api/v1/auth/change-password',
    {
      preHandler: requirePermission('auth:read'),
      schema: {
        tags: ['auth'],
        summary: 'Cambiar la propia contraseña',
        body: {
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string', description: 'Contraseña actual' },
            newPassword: { type: 'string', description: 'Contraseña nueva (mínimo 10 caracteres, con letra y número)' },
          },
        },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const input = changePasswordSchema.parse(request.body);
      const user = await repo.findById(actor.id);
      if (!user) throw new NotFoundError('Usuario', actor.id);
      if (!(await verifyPassword(input.currentPassword, user.password_hash))) {
        throw new ValidationError('La contraseña actual no es correcta');
      }
      await repo.setPassword(user.id, await hashPassword(input.newPassword), user.id);
      await audit(request, 'PASSWORD_CHANGE', user.id, null);
      return { message: 'Contraseña actualizada; vuelve a iniciar sesión' };
    },
  );

  // -------------------------------------------------------------------------
  // Administración de usuarios
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/users',
    { preHandler: requirePermission('users:manage'), schema: { tags: ['usuarios'], summary: 'Listar usuarios' } },
    async (request) => {
      const query = listUsersSchema.parse(request.query);
      const result = await repo.list({
        search: query.search,
        role: query.role,
        active: query.active === undefined ? undefined : query.active === 'true',
        page: query.page,
        pageSize: query.pageSize,
      });
      return {
        data: result.rows.map(toPublicUser),
        pagination: paginationMeta(query, result.total),
      };
    },
  );

  app.get(
    '/api/v1/users/:id',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['usuarios'], summary: 'Obtener usuario' },
    },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      const user = await repo.findById(id);
      if (!user) throw new NotFoundError('Usuario', id);
      return toPublicUser(user);
    },
  );

  app.post(
    '/api/v1/users',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['usuarios'], summary: 'Crear usuario' },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const input = createUserSchema.parse(request.body);
      await assertWorkerExists(input.workerId);
      const passwordHash = await hashPassword(input.password);
      const user = await guarded(() =>
        repo.create({
          id: randomUUID(),
          username: input.username,
          email: input.email,
          fullName: input.fullName,
          passwordHash,
          role: input.role,
          workerId: input.workerId ?? null,
          departmentIds: input.departmentIds,
          actorId: actor.id,
        }),
      );
      await audit(request, 'USER_CREATE', user.id, toPublicUser(user));
      return reply.status(201).send(toPublicUser(user));
    },
  );

  app.put(
    '/api/v1/users/:id',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['usuarios'], summary: 'Actualizar usuario' },
    },
    async (request) => {
      const actor = actorOf(request);
      const { id } = idParamsSchema.parse(request.params);
      const input = updateUserSchema.parse(request.body);
      const before = await repo.findById(id);
      if (!before) throw new NotFoundError('Usuario', id);
      const updated = await guarded(() =>
        repo.update({
          id,
          email: input.email,
          fullName: input.fullName,
          role: input.role,
          active: input.active,
          departmentIds: input.departmentIds,
          actorId: actor.id,
        }),
      );
      await audit(request, 'USER_UPDATE', id, toPublicUser(updated), toPublicUser(before));
      return toPublicUser(updated);
    },
  );

  app.delete(
    '/api/v1/users/:id',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['usuarios'], summary: 'Desactivar usuario (baja lógica)' },
    },
    async (request) => {
      const actor = actorOf(request);
      const { id } = idParamsSchema.parse(request.params);
      if (id === actor.id) throw new ValidationError('No puedes desactivar tu propio usuario');
      const before = await repo.findById(id);
      if (!before) throw new NotFoundError('Usuario', id);
      const updated = await guarded(() => repo.deactivate(id, actor.id));
      await audit(request, 'USER_DEACTIVATE', id, toPublicUser(updated), toPublicUser(before));
      return toPublicUser(updated);
    },
  );

  app.post(
    '/api/v1/users/:id/reset-password',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['usuarios'], summary: 'Restablecer contraseña de un usuario' },
    },
    async (request) => {
      const actor = actorOf(request);
      const { id } = idParamsSchema.parse(request.params);
      const input = resetPasswordSchema.parse(request.body);
      const user = await repo.findById(id);
      if (!user) throw new NotFoundError('Usuario', id);
      await repo.setPassword(id, await hashPassword(input.newPassword), actor.id);
      await audit(request, 'PASSWORD_RESET', id, null);
      return { message: 'Contraseña restablecida y sesiones revocadas' };
    },
  );

  // -------------------------------------------------------------------------
  // Perfiles y permisos
  // -------------------------------------------------------------------------
  app.get(
    '/api/v1/roles',
    { preHandler: requirePermission('users:manage'), schema: { tags: ['perfiles'], summary: 'Listar perfiles' } },
    async () => repo.listRoles(),
  );

  app.get(
    '/api/v1/permissions',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['perfiles'], summary: 'Listar permisos' },
    },
    async () => repo.listPermissions(),
  );

  app.put(
    '/api/v1/roles/:code/permissions',
    {
      preHandler: requirePermission('users:manage'),
      schema: { tags: ['perfiles'], summary: 'Reemplazar permisos de un perfil' },
    },
    async (request) => {
      const actor = actorOf(request);
      const { code } = roleParamsSchema.parse(request.params);
      const { permissions } = rolePermissionsSchema.parse(request.body);
      const role = code.toUpperCase();
      if (!isRole(role)) throw new ValidationError(`Perfil inválido: ${code}`);
      if (role === 'ADMIN') {
        const all = (await repo.listPermissions()).map((permission) => permission.code);
        const missing = all.filter((permission) => !permissions.includes(permission));
        if (missing.length > 0) {
          throw new ValidationError('El perfil ADMIN debe conservar todos los permisos', { missing });
        }
      }
      const before = await repo.permissionsForRole(role as Role);
      await guarded(() => repo.replaceRolePermissions(role as Role, permissions, actor.id));
      const after = await repo.permissionsForRole(role as Role);
      await audit(request, 'ROLE_PERMISSIONS_UPDATE', role, after, before);
      return { role, permissions: after };
    },
  );

  // -------------------------------------------------------------------------
  // API interna para otros microservicios
  // -------------------------------------------------------------------------
  app.get(
    '/internal/users/:id',
    { schema: { tags: ['interno'], summary: 'Identidad mínima de un usuario (servicios internos)' } },
    async (request) => {
      const { id } = idParamsSchema.parse(request.params);
      const user = await repo.findById(id);
      if (!user) throw new NotFoundError('Usuario', id);
      return {
        id: user.id,
        username: user.username,
        role: user.role_code,
        active: user.active,
        departmentIds: user.department_ids,
      };
    },
  );

  app.get(
    '/internal/roles/:code/permissions',
    { schema: { tags: ['interno'], summary: 'Permisos vigentes de un perfil' } },
    async (request) => {
      const { code } = roleParamsSchema.parse(request.params);
      const role = code.toUpperCase();
      if (!isRole(role)) throw new ValidationError(`Perfil inválido: ${code}`);
      return { role, permissions: await repo.permissionsForRole(role) };
    },
  );

  app.post(
    '/internal/authorize',
    { schema: { tags: ['interno'], summary: 'Verificar un permiso para un perfil' } },
    async (request) => {
      const body = request.body as { role?: unknown; permission?: unknown } | null;
      if (typeof body?.role !== 'string' || !isRole(body.role)) {
        throw new ValidationError('Perfil inválido');
      }
      if (typeof body.permission !== 'string') throw new ValidationError('Permiso inválido');
      const permissions = await repo.permissionsForRole(body.role);
      if (!permissions.includes(body.permission)) {
        throw new ForbiddenError(`Falta el permiso ${body.permission}`);
      }
      return { allowed: true };
    },
  );
};
