import { randomUUID } from 'node:crypto';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type Db,
} from '@controlpro/platform';
import type { WorkerRow } from './domain.js';

type Row = Record<string, unknown>;

const WORKER_SELECT = `SELECT * FROM v_workers_full`;

export interface ListFilters {
  search?: string;
  active?: boolean;
  departmentId?: string;
  areaId?: string;
  laborStatus?: string;
  page: number;
  pageSize: number;
  scopeDepartmentIds?: string[] | null;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

interface CatalogSpec {
  table: string;
  fields: Record<string, string>;
  returning: string;
  search: string[];
  orderBy: string;
  departmentColumn?: string;
}

const CATALOGS: Record<string, CatalogSpec> = {
  departments: {
    table: 'departments',
    fields: { code: 'code', name: 'name', description: 'description', active: 'active' },
    returning: `id, code, name, description, active, created_at AS "createdAt", updated_at AS "updatedAt"`,
    search: ['code', 'name'],
    orderBy: 'name',
  },
  areas: {
    table: 'areas',
    fields: {
      departmentId: 'department_id',
      code: 'code',
      name: 'name',
      description: 'description',
      active: 'active',
    },
    returning: `id, department_id AS "departmentId", code, name, description, active,
                created_at AS "createdAt", updated_at AS "updatedAt"`,
    search: ['code', 'name'],
    orderBy: 'name',
    departmentColumn: 'department_id',
  },
  positions: {
    table: 'positions',
    fields: { code: 'code', name: 'name', description: 'description', active: 'active' },
    returning: `id, code, name, description, active, created_at AS "createdAt", updated_at AS "updatedAt"`,
    search: ['code', 'name'],
    orderBy: 'name',
  },
  shifts: {
    table: 'shifts',
    fields: {
      name: 'name',
      startTime: 'start_time',
      endTime: 'end_time',
      toleranceMinutes: 'tolerance_minutes',
      breakMinutes: 'break_minutes',
      active: 'active',
    },
    returning: `id, name, start_time AS "startTime", end_time AS "endTime",
                tolerance_minutes AS "toleranceMinutes", break_minutes AS "breakMinutes", active,
                created_at AS "createdAt", updated_at AS "updatedAt"`,
    search: ['name'],
    orderBy: 'name',
  },
  schedules: {
    table: 'schedules',
    fields: { name: 'name', shiftId: 'shift_id', weekdays: 'weekdays', active: 'active' },
    returning: `id, name, shift_id AS "shiftId", weekdays, active,
                created_at AS "createdAt", updated_at AS "updatedAt"`,
    search: ['name'],
    orderBy: 'name',
  },
};

const setActor = async (tx: Db, actorId: string | null): Promise<void> => {
  await tx.query("SELECT set_config('app.user_id', $1, true)", [actorId ?? '']);
};

const toCatalogValues = (
  spec: CatalogSpec,
  input: Record<string, unknown>,
): { columns: string[]; values: unknown[] } => {
  const columns: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(spec.fields)) {
    const value = input[key];
    if (value === undefined) continue;
    columns.push(column);
    values.push(value);
  }
  return { columns, values };
};

export class WorkersRepository {
  constructor(private readonly db: Db) {}

  // --- Catálogos -----------------------------------------------------------
  async listCatalog(
    key: string,
    filters: {
      search?: string;
      active?: boolean;
      departmentId?: string;
      page: number;
      pageSize: number;
      scopeDepartmentIds?: string[] | null;
    },
  ): Promise<Page<Row>> {
    const spec = this.spec(key);
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(`(${spec.search.map((column) => `${column} ILIKE $${params.length}`).join(' OR ')})`);
    }
    if (filters.active !== undefined) {
      params.push(filters.active);
      conditions.push(`active = $${params.length}`);
    }
    if (spec.departmentColumn && filters.departmentId) {
      params.push(filters.departmentId);
      conditions.push(`${spec.departmentColumn} = $${params.length}`);
    }
    if (spec.departmentColumn && filters.scopeDepartmentIds) {
      params.push(filters.scopeDepartmentIds);
      conditions.push(`${spec.departmentColumn} = ANY($${params.length}::uuid[])`);
    }
    if (!spec.departmentColumn && filters.scopeDepartmentIds) {
      params.push(filters.scopeDepartmentIds);
      conditions.push(`id = ANY($${params.length}::uuid[])`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM ${spec.table} ${where}`,
      params,
    );
    const rows = await this.db.query(
      `SELECT ${spec.returning} FROM ${spec.table} ${where}
        ORDER BY ${spec.orderBy}
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filters.pageSize, (filters.page - 1) * filters.pageSize],
    );
    return { rows: rows.rows, total: Number(total.rows[0]?.total ?? 0) };
  }

  async getCatalog(key: string, id: string): Promise<Row | null> {
    const spec = this.spec(key);
    const result = await this.db.query(`SELECT ${spec.returning} FROM ${spec.table} WHERE id = $1`, [id]);
    return result.rows[0] ?? null;
  }

  async createCatalog(
    key: string,
    input: Record<string, unknown>,
    actorId: string,
  ): Promise<Row> {
    const spec = this.spec(key);
    const { columns, values } = toCatalogValues(spec, input);
    if (!columns.length) throw new ValidationError('Sin datos para crear');
    const params = [...values, actorId];
    const result = await this.db.query(
      `INSERT INTO ${spec.table} (${columns.join(', ')}, created_by, updated_by)
       VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}, $${params.length}, $${params.length})
       RETURNING ${spec.returning}`,
      params,
    );
    return result.rows[0]!;
  }

  async updateCatalog(
    key: string,
    id: string,
    input: Record<string, unknown>,
    actorId: string,
  ): Promise<Row> {
    const spec = this.spec(key);
    const { columns, values } = toCatalogValues(spec, input);
    if (!columns.length) throw new ValidationError('Sin datos para actualizar');
    const params = [...values, actorId, id];
    const assignments = columns.map((column, index) => `${column} = $${index + 1}`);
    const result = await this.db.query(
      `UPDATE ${spec.table}
          SET ${assignments.join(', ')}, updated_by = $${values.length + 1}
        WHERE id = $${params.length}
        RETURNING ${spec.returning}`,
      params,
    );
    if (!result.rows[0]) throw new NotFoundError('Registro', id);
    return result.rows[0];
  }

  async deactivateCatalog(key: string, id: string, actorId: string): Promise<Row> {
    const spec = this.spec(key);
    const result = await this.db.query(
      `UPDATE ${spec.table} SET active = FALSE, updated_by = $2 WHERE id = $1 RETURNING ${spec.returning}`,
      [id, actorId],
    );
    if (!result.rows[0]) throw new NotFoundError('Registro', id);
    return result.rows[0];
  }

  private spec(key: string): CatalogSpec {
    const spec = CATALOGS[key];
    if (!spec) throw new ValidationError(`Catálogo desconocido: ${key}`);
    return spec;
  }

  // --- Trabajadores --------------------------------------------------------
  async listWorkers(filters: ListFilters): Promise<Page<WorkerRow>> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(`(rut ILIKE $${params.length} OR full_name ILIKE $${params.length})`);
    }
    if (filters.active !== undefined) {
      params.push(filters.active);
      conditions.push(`active = $${params.length}`);
    }
    if (filters.departmentId) {
      params.push(filters.departmentId);
      conditions.push(`department_id = $${params.length}`);
    }
    if (filters.areaId) {
      params.push(filters.areaId);
      conditions.push(`area_id = $${params.length}`);
    }
    if (filters.laborStatus) {
      params.push(filters.laborStatus);
      conditions.push(`labor_status = $${params.length}`);
    }
    if (filters.scopeDepartmentIds) {
      params.push(filters.scopeDepartmentIds);
      conditions.push(`department_id = ANY($${params.length}::uuid[])`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = await this.db.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM v_workers_full ${where}`,
      params,
    );
    const result = await this.db.query<WorkerRow>(
      `${WORKER_SELECT} ${where}
        ORDER BY active DESC, last_name, first_name
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filters.pageSize, (filters.page - 1) * filters.pageSize],
    );
    return { rows: result.rows, total: Number(total.rows[0]?.total ?? 0) };
  }

  async findWorker(id: string): Promise<WorkerRow | null> {
    const result = await this.db.query<WorkerRow>(`${WORKER_SELECT} WHERE id = $1`, [id]);
    return result.rows[0] ?? null;
  }

  async findWorkerByRut(rut: string): Promise<WorkerRow | null> {
    const result = await this.db.query<WorkerRow>(`${WORKER_SELECT} WHERE rut = $1`, [rut]);
    return result.rows[0] ?? null;
  }

  async createWorker(input: Record<string, unknown>, actorId: string): Promise<WorkerRow> {
    const id = randomUUID();
    const worker = await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      const result = await tx.query<WorkerRow>(
        `SELECT * FROM sp_worker_create(
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
         )`,
        [
          id,
          input.rut,
          input.firstName,
          input.lastName,
          input.secondLastName ?? null,
          input.email || null,
          input.phone || null,
          input.birthDate ?? null,
          input.hireDate,
          input.departmentId,
          input.areaId ?? null,
          input.positionId,
          input.contractType,
          input.laborStatus ?? 'ACTIVO',
          input.supervisorId ?? null,
          input.scheduleId ?? null,
          input.observations ?? '',
          actorId,
        ],
      );
      if (!result.rows[0]) throw new ValidationError('No se pudo crear el trabajador');
      return result.rows[0];
    });
    const full = await this.findWorker(worker.id);
    if (!full) throw new NotFoundError('Trabajador', worker.id);
    return full;
  }

  async updateWorker(id: string, input: Record<string, unknown>, actorId: string): Promise<WorkerRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query(
        `SELECT sp_worker_update($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          id,
          input.firstName,
          input.lastName,
          input.secondLastName ?? null,
          input.email || null,
          input.phone || null,
          input.birthDate ?? null,
          input.departmentId,
          input.areaId ?? null,
          input.positionId,
          input.contractType,
          input.laborStatus,
          input.supervisorId ?? null,
          input.scheduleId ?? null,
          input.observations ?? '',
          actorId,
        ],
      );
    });
    const full = await this.findWorker(id);
    if (!full) throw new NotFoundError('Trabajador', id);
    return full;
  }

  async deactivateWorker(id: string, actorId: string): Promise<WorkerRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query('SELECT sp_worker_deactivate($1, $2)', [id, actorId]);
    });
    const full = await this.findWorker(id);
    if (!full) throw new NotFoundError('Trabajador', id);
    return full;
  }

  async reactivateWorker(id: string, actorId: string): Promise<WorkerRow> {
    await this.db.transaction(async (tx) => {
      await setActor(tx, actorId);
      await tx.query('SELECT sp_worker_reactivate($1, $2)', [id, actorId]);
    });
    const full = await this.findWorker(id);
    if (!full) throw new NotFoundError('Trabajador', id);
    return full;
  }

  async workerHistory(id: string, limit = 50): Promise<Row[]> {
    const result = await this.db.query(
      `SELECT id, operation, version, before AS "beforeData", after AS "afterData",
              changed_by AS "changedBy", changed_at AS "changedAt"
         FROM worker_history WHERE worker_id = $1 ORDER BY changed_at DESC LIMIT $2`,
      [id, limit],
    );
    return result.rows;
  }

  async organization(): Promise<{
    departments: Row[];
    positions: Row[];
    contractTypes: Row[];
    laborStatuses: Row[];
    shifts: Row[];
  }> {
    const [departments, positions, contractTypes, laborStatuses, shifts] = await Promise.all([
      this.db.query(
        `SELECT id, code, name FROM departments WHERE active ORDER BY name`,
      ),
      this.db.query(`SELECT id, code, name FROM positions WHERE active ORDER BY name`),
      this.db.query(`SELECT code, name FROM contract_types ORDER BY name`),
      this.db.query(`SELECT code, name FROM labor_statuses ORDER BY name`),
      this.db.query(
        `SELECT id, name, start_time AS "startTime", end_time AS "endTime" FROM shifts WHERE active ORDER BY name`,
      ),
    ]);
    return {
      departments: departments.rows,
      positions: positions.rows,
      contractTypes: contractTypes.rows,
      laborStatuses: laborStatuses.rows,
      shifts: shifts.rows,
    };
  }

  async assertRutAvailable(rut: string, excludeId?: string): Promise<void> {
    const existing = await this.findWorkerByRut(rut);
    if (existing && existing.id !== excludeId) {
      throw new ConflictError('Ya existe un trabajador con ese RUT');
    }
  }
}
