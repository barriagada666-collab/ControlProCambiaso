import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_INTERNAL_TOKEN, TEST_JWT_SECRET } from '@controlpro/platform/testing';

/**
 * Prueba de integración de extremo a extremo: levanta los ocho microservicios y el
 * API Gateway como procesos independientes, cada uno con su propia base PGlite,
 * y ejecuta un flujo real de negocio a través del gateway.
 */

const SERVICE_NAMES = [
  'audit',
  'identity',
  'workers',
  'attendance',
  'absences',
  'calendar',
  'imports',
  'reports',
  'gateway',
] as const;
type ServiceName = (typeof SERVICE_NAMES)[number];

interface RunningService {
  name: ServiceName;
  child: ChildProcess;
  output: () => string;
}

interface ApiResponse<T> {
  status: number;
  body: T;
  headers: Headers;
  text: string;
}

interface Session {
  accessToken: string;
  refreshToken: string;
  user: { id: string; username: string; role: string };
}

interface CatalogRow {
  id: string;
  code: string;
}

interface WorkerRow {
  id: string;
  rut: string;
  departmentId: string;
}

interface AttendanceRow {
  id: string;
  status: string;
  workerId: string;
}

interface AbsenceRow {
  id: string;
  status: string;
  typeCode: string;
}

interface ImportRow {
  id: string;
  kind: string;
  decision: string;
}

interface ImportBatch {
  id: string;
  status: string;
}

interface GanttResponse {
  rows: Array<{ workerId: string; days: Array<{ date: string; kind: string; status: string | null }> }>;
}

interface ReportRun {
  id: string;
  status: string;
  rowCount: number | null;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

let tempRoot = '';
let gatewayUrl = '';
let services: RunningService[] = [];
let serviceUrls = {} as Record<ServiceName, string>;

const startService = (name: ServiceName, port: number, env: NodeJS.ProcessEnv): RunningService => {
  const child = spawn(
    process.execPath,
    [
      join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      join(process.cwd(), 'services', name, 'src', 'index.ts'),
    ],
    {
      cwd: process.cwd(),
      env: { ...env, PORT: String(port), DB_DATA_DIR: join(tempRoot, name) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  let log = '';
  const collect = (chunk: Buffer): void => {
    log = `${log}${chunk.toString()}`.slice(-20_000);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  return { name, child, output: () => log };
};

const waitForHealth = async (service: RunningService, url: string): Promise<void> => {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (service.child.exitCode !== null) {
      throw new Error(
        `${service.name} terminó con código ${service.child.exitCode}\n${service.output()}`,
      );
    }
    try {
      const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch {
      // El servicio aún no escucha; se reintenta.
    }
    await delay(300);
  }
  throw new Error(`Tiempo de espera agotado para ${service.name}\n${service.output()}`);
};

const stopService = async (service: RunningService): Promise<void> => {
  if (service.child.exitCode !== null) return;
  service.child.kill('SIGTERM');
  await Promise.race([once(service.child, 'exit'), delay(5_000)]);
  if (service.child.exitCode === null) {
    service.child.kill('SIGKILL');
    await Promise.race([once(service.child, 'exit'), delay(2_000)]);
  }
};

const api = async <T>(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<ApiResponse<T>> => {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${gatewayUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  const body = (text && contentType.includes('json') ? JSON.parse(text) : text) as T;
  return { status: response.status, body, headers: response.headers, text };
};

const expectStatus = <T>(response: ApiResponse<T>, status: number, label: string): T => {
  if (response.status !== status) {
    throw new Error(
      `${label}: se esperaba ${status} y se recibió ${response.status}: ${response.text.slice(0, 800)}`,
    );
  }
  return response.body;
};

beforeAll(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'controlpro-e2e-'));
  const ports = {} as Record<ServiceName, number>;
  for (const name of SERVICE_NAMES) ports[name] = await freePort();

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    JWT_SECRET: TEST_JWT_SECRET,
    INTERNAL_TOKEN: TEST_INTERNAL_TOKEN,
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'E2eAdmin123!',
    ADMIN_EMAIL: 'admin@e2e.local',
    LOG_LEVEL: 'silent',
  };
  for (const name of SERVICE_NAMES) {
    env[`${name.toUpperCase()}_URL`] = `http://127.0.0.1:${ports[name]}`;
    serviceUrls[name] = `http://127.0.0.1:${ports[name]}`;
  }
  env.AUDIT_URL = `http://127.0.0.1:${ports.audit}`;

  // Los servicios deben estar disponibles antes de que el gateway agregue su documentación.
  const backend = SERVICE_NAMES.filter((name) => name !== 'gateway').map((name) =>
    startService(name, ports[name], env),
  );
  services.push(...backend);
  await Promise.all(backend.map((service) => waitForHealth(service, serviceUrls[service.name])));
  const gateway = startService('gateway', ports.gateway, env);
  services.push(gateway);
  await waitForHealth(gateway, serviceUrls.gateway);
  gatewayUrl = serviceUrls.gateway;
}, 240_000);

afterAll(async () => {
  for (const service of [...services].reverse()) await stopService(service);
  if (tempRoot) {
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}, 60_000);

describe('sistema completo', () => {
  it(
    'opera de extremo a extremo sobre microservicios independientes',
    async () => {
      const today = new Date().toISOString().slice(0, 10);
      const importedDate = addDays(today, -2);
      const absenceDate = addDays(today, 5);

      // --- Documentación agregada de los ocho servicios ---------------------
      for (const name of SERVICE_NAMES) {
        if (name === 'gateway') continue;
        const response = await fetch(`${serviceUrls[name]}/openapi.json`);
        expect(response.status, `${name} publica OpenAPI`).toBe(200);
        const spec = (await response.json()) as { paths?: Record<string, unknown> };
        expect(Object.keys(spec.paths ?? {}).length, `${name} documenta rutas`).toBeGreaterThan(0);
      }
      const docs = expectStatus(
        await api<{ paths: Record<string, unknown> }>('GET', '/openapi.json'),
        200,
        'OpenAPI',
      );
      const paths = Object.keys(docs.paths);
      for (const prefix of [
        '/api/v1/auth',
        '/api/v1/workers',
        '/api/v1/attendance',
        '/api/v1/absences',
        '/api/v1/calendar',
        '/api/v1/imports',
        '/api/v1/reports',
        '/api/v1/audit',
      ]) {
        expect(
          paths.some((path) => path.startsWith(prefix)),
          `OpenAPI contiene ${prefix}. Rutas: ${paths.slice(0, 60).join(', ')}`,
        ).toBe(true);
      }
      expect(paths.some((path) => path.startsWith('/internal'))).toBe(false);

      // --- Autenticación ----------------------------------------------------
      expectStatus(
        await api('POST', '/api/v1/auth/login', {
          body: { username: 'admin', password: 'incorrecta' },
        }),
        401,
        'Login inválido',
      );
      const admin = expectStatus(
        await api<Session>('POST', '/api/v1/auth/login', {
          body: { username: 'admin', password: 'E2eAdmin123!' },
        }),
        200,
        'Login administrador',
      );
      expect(admin.user.role).toBe('ADMIN');
      const me = expectStatus(
        await api<{ user: { role: string } }>('GET', '/api/v1/auth/me', {
          token: admin.accessToken,
        }),
        200,
        'Identidad actual',
      );
      expect(me.user.role).toBe('ADMIN');

      // --- Organización y trabajadores --------------------------------------
      const department1 = expectStatus(
        await api<CatalogRow>('POST', '/api/v1/departments', {
          token: admin.accessToken,
          body: { code: 'E2E1', name: 'Operaciones E2E', description: '', active: true },
        }),
        201,
        'Crear departamento 1',
      );
      const department2 = expectStatus(
        await api<CatalogRow>('POST', '/api/v1/departments', {
          token: admin.accessToken,
          body: { code: 'E2E2', name: 'Administración E2E', description: '', active: true },
        }),
        201,
        'Crear departamento 2',
      );
      const position = expectStatus(
        await api<CatalogRow>('POST', '/api/v1/positions', {
          token: admin.accessToken,
          body: { code: 'OPE', name: 'Operador', description: '', active: true },
        }),
        201,
        'Crear cargo',
      );
      const workerPayload = {
        hireDate: addDays(today, -30),
        firstName: 'Ana',
        lastName: 'Pérez',
        secondLastName: 'Soto',
        departmentId: department1.id,
        positionId: position.id,
        contractType: 'INDEFINIDO',
        laborStatus: 'ACTIVO',
        observations: '',
      };
      const worker1 = expectStatus(
        await api<WorkerRow>('POST', '/api/v1/workers', {
          token: admin.accessToken,
          body: { ...workerPayload, rut: '12.345.678-5' },
        }),
        201,
        'Crear trabajador 1',
      );
      const worker2 = expectStatus(
        await api<WorkerRow>('POST', '/api/v1/workers', {
          token: admin.accessToken,
          body: { ...workerPayload, rut: '11.111.111-1', departmentId: department2.id },
        }),
        201,
        'Crear trabajador 2',
      );
      expect(worker1.rut).toBe('12345678-5');

      // --- Asistencia ------------------------------------------------------
      const attendance = expectStatus(
        await api<AttendanceRow>('POST', '/api/v1/attendance', {
          token: admin.accessToken,
          body: {
            workerId: worker1.id,
            workDate: today,
            status: 'P',
            checkIn: `${today}T08:00:00-03:00`,
            checkOut: `${today}T17:00:00-03:00`,
          },
        }),
        201,
        'Registrar asistencia',
      );
      expect(attendance.status).toBe('P');
      const summary = expectStatus(
        await api<{
          data: Array<{ workerId: string; attendanceRate: number; attendedDays: number }>;
        }>(
          'GET',
          `/api/v1/attendance/summary?dateFrom=${importedDate}&dateTo=${today}&workerId=${worker1.id}`,
          { token: admin.accessToken },
        ),
        200,
        'Resumen de asistencia',
      ).data.find((row) => row.workerId === worker1.id);
      expect(summary?.attendanceRate).toBe(100);
      expect(summary?.attendedDays).toBe(1);

      // --- Ausencia aprobada ------------------------------------------------
      const absence = expectStatus(
        await api<AbsenceRow>('POST', '/api/v1/absences', {
          token: admin.accessToken,
          body: {
            workerId: worker1.id,
            typeCode: 'PE',
            startDate: absenceDate,
            endDate: absenceDate,
            reason: 'Trámite personal autorizado',
          },
        }),
        201,
        'Solicitar ausencia',
      );
      expect(absence.status).toBe('PENDING');
      const reviewed = expectStatus(
        await api<AbsenceRow>('POST', `/api/v1/absences/${absence.id}/review`, {
          token: admin.accessToken,
          body: { decision: 'APPROVED', comment: 'Aprobado en E2E' },
        }),
        200,
        'Aprobar ausencia',
      );
      expect(reviewed.status).toBe('APPROVED');

      // --- Carta Gantt ------------------------------------------------------
      const gantt = expectStatus(
        await api<GanttResponse>(
          'GET',
          `/api/v1/calendar/gantt?dateFrom=${importedDate}&dateTo=${absenceDate}&workerId=${worker1.id}`,
          { token: admin.accessToken },
        ),
        200,
        'Carta Gantt',
      );
      const ganttRow = gantt.rows.find((row) => row.workerId === worker1.id);
      expect(ganttRow).toBeDefined();
      expect(ganttRow?.days.find((day) => day.date === today)?.status).toBe('P');
      expect(ganttRow?.days.find((day) => day.date === absenceDate)?.status).toBe('PE');

      // --- Importación inteligente -----------------------------------------
      const csv = `RUT,Fecha,Estado\n12.345.678-5,${importedDate},P\n`;
      const created = expectStatus(
        await api<{ batch: ImportBatch; reused: boolean; rows: ImportRow[] }>(
          'POST',
          '/api/v1/imports',
          {
            token: admin.accessToken,
            body: { sourceType: 'CSV', fileName: 'e2e.csv', text: csv, autoAnalyze: true },
          },
        ),
        201,
        'Crear importación',
      );
      expect(created.batch.status).toBe('ANALYZED');
      expect(created.rows).toHaveLength(1);
      const importRow = created.rows[0];
      if (!importRow) throw new Error('La importación no generó filas');
      expect(importRow.kind).toBe('NEW');

      const reused = expectStatus(
        await api<{ batch: ImportBatch; reused: boolean }>('POST', '/api/v1/imports', {
          token: admin.accessToken,
          body: { sourceType: 'CSV', fileName: 'e2e.csv', text: csv, autoAnalyze: true },
        }),
        200,
        'Reintento idempotente',
      );
      expect(reused.reused).toBe(true);
      expect(reused.batch.id).toBe(created.batch.id);

      expectStatus(
        await api('POST', `/api/v1/imports/${created.batch.id}/rows/${importRow.id}/decision`, {
          token: admin.accessToken,
          body: { decision: 'ACCEPT_IMPORTED' },
        }),
        200,
        'Aceptar fila importada',
      );
      const committed = expectStatus(
        await api<ImportBatch>('POST', `/api/v1/imports/${created.batch.id}/commit`, {
          token: admin.accessToken,
        }),
        200,
        'Confirmar importación',
      );
      expect(committed.status).toBe('COMMITTED');
      const importedList = expectStatus(
        await api<{ data: AttendanceRow[] }>(
          'GET',
          `/api/v1/attendance?dateFrom=${importedDate}&dateTo=${importedDate}&workerId=${worker1.id}`,
          { token: admin.accessToken },
        ),
        200,
        'Asistencia importada',
      );
      expect(importedList.data).toHaveLength(1);

      // --- Informes --------------------------------------------------------
      const report = expectStatus(
        await api<{ data: ReportRun }>('POST', '/api/v1/reports/runs', {
          token: admin.accessToken,
          body: {
            template: 'ATTENDANCE_PERIOD',
            dateFrom: importedDate,
            dateTo: today,
            format: 'JSON',
          },
        }),
        201,
        'Generar informe',
      );
      expect(report.data.status).toBe('COMPLETED');
      expect(report.data.rowCount).toBeGreaterThanOrEqual(2);
      const exported = expectStatus(
        await api<string>('GET', `/api/v1/reports/runs/${report.data.id}/export?format=CSV`, {
          token: admin.accessToken,
        }),
        200,
        'Exportar informe',
      );
      expect(exported).toContain('Pérez');

      // --- RBAC con supervisor y visualizador -------------------------------
      const supervisorUser = expectStatus(
        await api<{ id: string; username: string; role: string }>('POST', '/api/v1/users', {
          token: admin.accessToken,
          body: {
            username: 'supervisor.e2e',
            email: 'supervisor.e2e@controlpro.local',
            fullName: 'Supervisor E2E',
            password: 'Supervisor123!',
            role: 'SUPERVISOR',
            departmentIds: [department1.id],
          },
        }),
        201,
        'Crear supervisor',
      );
      expect(supervisorUser.role).toBe('SUPERVISOR');
      const supervisorLogin = expectStatus(
        await api<Session>('POST', '/api/v1/auth/login', {
          body: { username: 'supervisor.e2e', password: 'Supervisor123!' },
        }),
        200,
        'Login supervisor',
      );
      const scoped = expectStatus(
        await api<{ data: WorkerRow[] }>('GET', '/api/v1/workers?pageSize=100', {
          token: supervisorLogin.accessToken,
        }),
        200,
        'Trabajadores del supervisor',
      );
      expect(scoped.data.map((worker) => worker.id)).toContain(worker1.id);
      expect(scoped.data.map((worker) => worker.id)).not.toContain(worker2.id);
      expectStatus(
        await api('GET', '/api/v1/users', { token: supervisorLogin.accessToken }),
        403,
        'Supervisor no administra usuarios',
      );

      expectStatus(
        await api('POST', '/api/v1/users', {
          token: admin.accessToken,
          body: {
            username: 'viewer.e2e',
            email: 'viewer.e2e@controlpro.local',
            fullName: 'Visualizador E2E',
            password: 'Viewer12345!',
            role: 'VIEWER',
            departmentIds: [],
          },
        }),
        201,
        'Crear visualizador',
      );
      const viewerLogin = expectStatus(
        await api<Session>('POST', '/api/v1/auth/login', {
          body: { username: 'viewer.e2e', password: 'Viewer12345!' },
        }),
        200,
        'Login visualizador',
      );
      expectStatus(
        await api('GET', '/api/v1/attendance', { token: viewerLogin.accessToken }),
        200,
        'Visualizador consulta asistencia',
      );
      expectStatus(
        await api('POST', '/api/v1/attendance', {
          token: viewerLogin.accessToken,
          body: { workerId: worker1.id, workDate: today, status: 'P' },
        }),
        403,
        'Visualizador no registra asistencia',
      );

      // --- Auditoría -------------------------------------------------------
      let auditActions: string[] = [];
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const events = expectStatus(
          await api<{ data: Array<{ action: string }> }>(
            'GET',
            '/api/v1/audit/events?pageSize=100',
            { token: admin.accessToken },
          ),
          200,
          'Consultar auditoría',
        );
        auditActions = events.data.map((event) => event.action);
        if (auditActions.includes('IMPORT_COMMIT') && auditActions.includes('REPORT_RUN')) break;
        await delay(500);
      }
      for (const action of [
        'LOGIN',
        'WORKER_CREATE',
        'ATTENDANCE_CREATE',
        'ABSENCE_CREATE',
        'IMPORT_COMMIT',
        'REPORT_RUN',
      ]) {
        expect(auditActions, `Auditoría registra ${action}`).toContain(action);
      }
    },
    300_000,
  );
});
