import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildServer,
  createAuditClient,
  createDb,
  createServiceClient,
  getServiceUrl,
  loadConfig,
  loadMigrationsFromDir,
  runMigrations,
  type AuthUser,
} from '@controlpro/platform';
import { registerReportsRoutes } from './routes.js';
import type { ReportSources, SourceContext } from './generator.js';
import type {
  AbsenceRecord,
  AbsenceSummaryRow,
  AttendanceRecord,
  AttendanceSummaryRow,
  WorkerRecord,
} from './domain.js';

const config = loadConfig('reports', 4007);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));

const audit = createAuditClient({
  url: config.auditUrl,
  internalToken: config.internalToken,
  service: config.name,
});

const workers = createServiceClient({
  baseUrl: getServiceUrl(config, 'workers'),
  internalToken: config.internalToken,
  serviceName: 'workers',
});
const attendance = createServiceClient({
  baseUrl: getServiceUrl(config, 'attendance'),
  internalToken: config.internalToken,
  serviceName: 'attendance',
});
const absences = createServiceClient({
  baseUrl: getServiceUrl(config, 'absences'),
  internalToken: config.internalToken,
  serviceName: 'absences',
});

interface Page<T> {
  data: T[];
  pagination?: { total: number; page?: number; pageSize?: number };
}

const MAX_PAGES = 50;
const PAGE_SIZE = 200;

const fetchAllPages = async <T>(load: (page: number) => Promise<Page<T>>): Promise<T[]> => {
  const all: T[] = [];
  let total = Number.POSITIVE_INFINITY;
  for (let page = 1; all.length < total; page += 1) {
    if (page > MAX_PAGES) {
      throw new Error(`El informe excede el máximo de ${MAX_PAGES * PAGE_SIZE} registros remotos`);
    }
    const response = await load(page);
    all.push(...response.data);
    total = response.pagination?.total ?? all.length;
    if (response.data.length === 0) break;
  }
  return all;
};

/** Ejecuta una consulta por cada departamento permitido; sin filtro se consulta una sola vez. */
const forEachScope = async <T>(
  departmentIds: string[] | undefined,
  load: (departmentId?: string) => Promise<T[]>,
): Promise<T[]> => {
  if (departmentIds && departmentIds.length === 0) return [];
  const scopes: Array<string | undefined> = departmentIds ?? [undefined];
  const results: T[] = [];
  for (const departmentId of scopes) {
    results.push(...(await load(departmentId)));
  }
  return results;
};

const sources: ReportSources = {
  async listWorkers(params, context?: SourceContext): Promise<WorkerRecord[]> {
    const rows = await forEachScope(params.departmentIds, (departmentId) =>
      fetchAllPages((page) =>
        workers.get<Page<WorkerRecord>>('/api/v1/workers', {
          user: context?.user as AuthUser | undefined,
          correlationId: context?.correlationId,
          query: {
            departmentId,
            workerId: params.workerId,
            page,
            pageSize: PAGE_SIZE,
          },
        }),
      ),
    );
    const unique = new Map<string, WorkerRecord>();
    for (const row of rows) unique.set(row.id, row);
    return [...unique.values()];
  },

  async listAttendance(params): Promise<AttendanceRecord[]> {
    return forEachScope(params.departmentIds, (departmentId) =>
      fetchAllPages((page) =>
        attendance.get<Page<AttendanceRecord>>('/internal/attendance/records', {
          query: {
            dateFrom: params.dateFrom,
            dateTo: params.dateTo,
            workerId: params.workerId,
            departmentId,
            page,
            pageSize: PAGE_SIZE,
          },
        }),
      ),
    );
  },

  async attendanceSummary(params): Promise<AttendanceSummaryRow[]> {
    return forEachScope(params.departmentIds, async (departmentId) => {
      const response = await attendance.get<{ data: AttendanceSummaryRow[] }>(
        '/internal/attendance/summary',
        {
          query: {
            dateFrom: params.dateFrom,
            dateTo: params.dateTo,
            workerId: params.workerId,
            departmentId,
          },
        },
      );
      return response.data;
    });
  },

  async listAbsences(params): Promise<AbsenceRecord[]> {
    return forEachScope(params.departmentIds, (departmentId) =>
      fetchAllPages((page) =>
        absences.get<Page<AbsenceRecord>>('/internal/absences/records', {
          query: {
            dateFrom: params.dateFrom,
            dateTo: params.dateTo,
            workerId: params.workerId,
            departmentId,
            page,
            pageSize: PAGE_SIZE,
          },
        }),
      ),
    );
  },

  async absenceSummary(params): Promise<AbsenceSummaryRow[]> {
    return forEachScope(params.departmentIds, async (departmentId) => {
      const response = await absences.get<{ data: AbsenceSummaryRow[] }>(
        '/internal/absences/summary',
        {
          query: {
            dateFrom: params.dateFrom,
            dateTo: params.dateTo,
            departmentId,
          },
        },
      );
      return response.data;
    });
  },
};

const app = await buildServer({
  name: 'reports',
  version: '1.0.0',
  description: 'Estadísticas, informes y exportaciones del sistema de control de asistencia',
  config,
  db,
  audit,
  internal: true,
  logger: { level: config.logLevel },
});

await registerReportsRoutes(app, { sources });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando reports service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
