import type { Db } from '@controlpro/platform';
import type { Role } from '@controlpro/platform';
import type { UserRow } from './domain.js';

const USER_SELECT = `
  SELECT u.id, u.username, u.email, u.full_name, u.password_hash, u.role_code, u.worker_id,
         u.active, u.must_change_password, u.failed_attempts, u.locked_until, u.last_login_at,
         u.created_at, u.updated_at,
         COALESCE(array_agg(ud.department_id ORDER BY ud.department_id)
                  FILTER (WHERE ud.department_id IS NOT NULL), '{}') AS department_ids
    FROM users u
    LEFT JOIN user_departments ud ON ud.user_id = u.id
`;

export interface CreateUserInput {
  id: string;
  username: string;
  email: string;
  fullName: string;
  passwordHash: string;
  role: Role;
  workerId?: string | null;
  departmentIds: string[];
  actorId: string;
}

export interface UpdateUserInput {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  active: boolean;
  departmentIds: string[];
  actorId: string;
}

export interface ListUsersFilters {
  search?: string;
  role?: Role;
  active?: boolean;
  page: number;
  pageSize: number;
}

export interface RefreshTokenRow {
  id: string;
  user_id: string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
}

const setActor = async (tx: Db, actorId: string): Promise<void> => {
  await tx.query("SELECT set_config('app.user_id', $1, true)", [actorId]);
};

export class IdentityRepository {
  constructor(private readonly db: Db) {}

  async findById(id: string): Promise<UserRow | null> {
    const result = await this.db.query<UserRow>(`${USER_SELECT} WHERE u.id = $1 GROUP BY u.id`, [id]);
    return result.rows[0] ?? null;
  }

  async findByUsername(username: string): Promise<UserRow | null> {
    const result = await this.db.query<UserRow>(`${USER_SELECT} WHERE u.username = $1 GROUP BY u.id`, [
      username,
    ]);
    return result.rows[0] ?? null;
  }

  async list(
    filters: ListUsersFilters,
  ): Promise<{ rows: UserRow[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(
        `(u.username ILIKE $${params.length} OR u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`,
      );
    }
    if (filters.role) {
      params.push(filters.role);
      conditions.push(`u.role_code = $${params.length}`);
    }
    if (filters.active !== undefined) {
      params.push(filters.active);
      conditions.push(`u.active = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = await this.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM users u ${where}`,
      params,
    );
    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;
    const rows = await this.db.query<UserRow>(
      `${USER_SELECT} ${where} GROUP BY u.id ORDER BY u.username
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      [...params, filters.pageSize, (filters.page - 1) * filters.pageSize],
    );
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async create(input: CreateUserInput): Promise<UserRow> {
    return this.db.transaction(async (tx) => {
      await setActor(tx, input.actorId);
      await tx.query(
        `SELECT sp_user_create($1::uuid, $2, $3, $4, $5, $6, $7::uuid, $8::uuid[], $9::uuid)`,
        [
          input.id,
          input.username,
          input.email,
          input.fullName,
          input.passwordHash,
          input.role,
          input.workerId ?? null,
          input.departmentIds,
          input.actorId,
        ],
      );
      const created = await tx.query<UserRow>(
        `${USER_SELECT} WHERE u.id = $1 GROUP BY u.id`,
        [input.id],
      );
      return created.rows[0]!;
    });
  }

  async update(input: UpdateUserInput): Promise<UserRow> {
    return this.db.transaction(async (tx) => {
      await setActor(tx, input.actorId);
      await tx.query(
        `SELECT sp_user_update($1::uuid, $2, $3, $4, $5, $6::uuid[], $7::uuid)`,
        [input.id, input.email, input.fullName, input.role, input.active, input.departmentIds, input.actorId],
      );
      const updated = await tx.query<UserRow>(
        `${USER_SELECT} WHERE u.id = $1 GROUP BY u.id`,
        [input.id],
      );
      return updated.rows[0]!;
    });
  }

  async deactivate(id: string, actorId: string): Promise<UserRow> {
    return this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query('SELECT sp_user_deactivate($1::uuid, $2::uuid)', [id, actorId]);
      const updated = await tx.query<UserRow>(`${USER_SELECT} WHERE u.id = $1 GROUP BY u.id`, [id]);
      return updated.rows[0]!;
    });
  }

  async setPassword(id: string, passwordHash: string, actorId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query(
        `UPDATE users
            SET password_hash = $2, must_change_password = FALSE, updated_by = $3,
                failed_attempts = 0, locked_until = NULL
          WHERE id = $1`,
        [id, passwordHash, actorId],
      );
      await tx.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [
        id,
      ]);
    });
  }

  async registerLogin(input: {
    userId: string;
    username: string;
    success: boolean;
    ip: string | null;
    userAgent: string | null;
  }): Promise<UserRow | null> {
    await this.db.query('SELECT sp_user_register_login($1::uuid, $2, $3, $4, $5)', [
      input.userId,
      input.username,
      input.success,
      input.ip,
      input.userAgent,
    ]);
    return this.findById(input.userId);
  }

  async permissionsForRole(role: Role): Promise<string[]> {
    const result = await this.db.query<{ permissions: string[] }>(
      'SELECT permissions FROM v_role_permissions WHERE role_code = $1',
      [role],
    );
    return result.rows[0]?.permissions ?? [];
  }

  async listRoles(): Promise<Array<{ roleCode: Role; roleName: string; permissions: string[] }>> {
    const result = await this.db.query<{ role_code: Role; role_name: string; permissions: string[] }>(
      'SELECT role_code, role_name, permissions FROM v_role_permissions ORDER BY role_code',
    );
    return result.rows.map((row) => ({
      roleCode: row.role_code,
      roleName: row.role_name,
      permissions: row.permissions,
    }));
  }

  async listPermissions(): Promise<Array<{ code: string; description: string }>> {
    return (await this.db.query<{ code: string; description: string }>(
      'SELECT code, description FROM permissions ORDER BY code',
    )).rows;
  }

  async replaceRolePermissions(role: Role, permissions: string[], actorId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      const unique = [...new Set(permissions)];
      const found = await tx.query<{ code: string }>(
        'SELECT code FROM permissions WHERE code = ANY($1::text[])',
        [unique],
      );
      if (found.rows.length !== unique.length) {
        const known = new Set(found.rows.map((row) => row.code));
        const unknown = unique.filter((permission) => !known.has(permission));
        throw new Error(`Permisos desconocidos: ${unknown.join(', ')}`);
      }
      await tx.query('DELETE FROM role_permissions WHERE role_code = $1', [role]);
      for (const permission of unique) {
        await tx.query('INSERT INTO role_permissions (role_code, permission_code) VALUES ($1, $2)', [
          role,
          permission,
        ]);
      }
    });
  }

  async createRefreshToken(input: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, user_agent)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5)`,
      [input.id, input.userId, input.tokenHash, input.expiresAt, input.userAgent],
    );
  }

  async findRefreshToken(tokenHash: string): Promise<RefreshTokenRow | null> {
    const result = await this.db.query<RefreshTokenRow>(
      'SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1',
      [tokenHash],
    );
    return result.rows[0] ?? null;
  }

  async revokeRefreshToken(id: string): Promise<void> {
    await this.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1::uuid', [id]);
  }

  async revokeUserTokens(userId: string): Promise<void> {
    await this.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1::uuid AND revoked_at IS NULL', [
      userId,
    ]);
  }
}
