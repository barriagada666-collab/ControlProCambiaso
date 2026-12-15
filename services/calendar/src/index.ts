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
} from '@controlpro/platform';
import type { AbsenceSpan, AttendanceDay, GanttSources } from './gantt.js';
import { registerCalendarRoutes } from './routes.js';

const config = loadConfig('calendar', 4005);
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
await runMigrations(db, await loadMigrationsFromDir(migrationsDir));

const audit = createAuditClient({
  url: config.auditUrl,
  internalToken: config.internalToken,
  service: config.name,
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

const gantt: GanttSources = {
  async fetchAttendance(params) {
    const response = await attendance.get<{ data: AttendanceDay[] }>(
      '/internal/attendance/records',
      {
        query: {
          dateFrom: params.dateFrom,
          dateTo: params.dateTo,
          workerId: params.workerId,
          departmentId: params.departmentId,
          page: 1,
          pageSize: 200,
        },
      },
    );
    return response.data;
  },
  async fetchAbsences(params) {
    const response = await absences.get<{ data: AbsenceSpan[] }>('/internal/absences/records', {
      query: {
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        workerId: params.workerId,
        departmentId: params.departmentId,
        page: 1,
        pageSize: 200,
      },
    });
    return response.data;
  },
};

const app = await buildServer({
  name: 'calendar',
  version: '1.0.0',
  description: 'Turnos, feriados y Carta Gantt del sistema de control de asistencia',
  config,
  db,
  audit,
  internal: true,
  logger: { level: config.logLevel },
});

await registerCalendarRoutes(app, { gantt });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Cerrando calendar service');
  await app.close();
  await db.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
