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
  RemoteServiceError,
} from '@controlpro/platform';
import type {
  AttendanceGateway,
  AttendanceImportRecord,
  AttendanceImportResult,
  ExistingAttendance,
  WorkerInfo,
  WorkersDirectory,
} from './directory.js';
import { registerImportRoutes } from './routes.js';

const config = loadConfig('imports', 4006);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));

const audit = createAuditClient({
  url: config.auditUrl,
  internalToken: config.internalToken,
  service: config.name,
});

const workersClient = createServiceClient({
  baseUrl: getServiceUrl(config, 'workers'),
  internalToken: config.internalToken,
  serviceName: 'workers',
});
const attendanceClient = createServiceClient({
  baseUrl: getServiceUrl(config, 'attendance'),
  internalToken: config.internalToken,
  serviceName: 'attendance',
});

const workers: WorkersDirectory = {
  async findByRut(rut: string): Promise<WorkerInfo | null> {
    try {
      const worker = await workersClient.get<{
        id: string;
        rut: string;
        fullName: string;
        departmentId: string;
        departmentName: string;
        active: boolean;
      }>(`/internal/workers/by-rut/${encodeURIComponent(rut)}`);
      return {
        id: worker.id,
        rut: worker.rut,
        fullName: worker.fullName,
        departmentId: worker.departmentId,
        departmentName: worker.departmentName,
        active: worker.active,
      };
    } catch (error) {
      if (error instanceof RemoteServiceError && error.status === 404) return null;
      throw error;
    }
  },
};

interface AttendanceItem extends ExistingAttendance {
  id: string;
  workerId: string;
  workDate: string;
  status: ExistingAttendance['status'];
  checkIn: string | null;
  checkOut: string | null;
  source: string;
  notes: string;
}

const attendance: AttendanceGateway = {
  async find(workerId: string, workDate: string): Promise<ExistingAttendance | null> {
    const response = await attendanceClient.get<{ data: AttendanceItem[] }>(
      '/internal/attendance/records',
      { query: { workerId, dateFrom: workDate, dateTo: workDate, page: 1, pageSize: 1 } },
    );
    const item = response.data[0];
    return item ?? null;
  },
  async bulkImport(records: AttendanceImportRecord[]): Promise<AttendanceImportResult> {
    const response = await attendanceClient.post<{
      inserted: Array<{ id: string; externalRef: string | null; workerId: string; workDate: string }>;
      skipped: unknown[];
    }>('/internal/attendance/bulk', { records });
    return {
      inserted: response.inserted.map((item) => ({
        id: item.id,
        externalRef: item.externalRef,
        workerId: item.workerId,
        workDate: item.workDate,
      })),
      skipped: response.skipped.length,
    };
  },
};

const app = await buildServer({
  name: 'imports',
  version: '1.0.0',
  description: 'Importación inteligente de asistencia y resolución de conflictos',
  config,
  db,
  audit,
  internal: true,
  bodyLimit: 25 * 1024 * 1024,
  logger: { level: config.logLevel },
});

await registerImportRoutes(app, { workers, attendance });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando imports service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
