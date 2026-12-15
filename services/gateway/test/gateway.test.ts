import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceConfig } from '@controlpro/platform';
import { TEST_INTERNAL_TOKEN, TEST_JWT_SECRET, signTestToken, testUser } from '@controlpro/platform/testing';
import { buildGateway } from '../src/server.js';

interface UpstreamCall {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body: unknown;
}

interface Upstream {
  app: FastifyInstance;
  url: string;
  calls: UpstreamCall[];
}

const startUpstream = async (name: string): Promise<Upstream> => {
  const app = Fastify({ logger: false });
  const calls: UpstreamCall[] = [];

  app.get('/openapi.json', async () => ({
    openapi: '3.0.3',
    info: { title: `${name} API`, version: '1.0.0' },
    tags: [{ name: `${name}-tag`, description: `API de ${name}` }],
    paths: {
      [`/api/v1/${name}/ping`]: {
        get: {
          tags: [`${name}-tag`],
          responses: {
            '200': {
              description: 'ok',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/Ping' } },
              },
            },
          },
        },
      },
      '/internal/secret': {
        get: { responses: { '200': { description: 'interno' } } },
      },
    },
    components: {
      schemas: { Ping: { type: 'object', properties: { ok: { type: 'boolean' } } } },
    },
  }));

  app.all('/*', async (request, reply) => {
    calls.push({
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body ?? null,
    });
    const path = request.url.split('?')[0] ?? request.url;
    if (path.endsWith('/slow')) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (path.endsWith('/fail')) {
      reply.status(500);
      return { error: { code: 'UPSTREAM_FAILURE', message: 'fallo simulado' } };
    }
    if (path.endsWith('/download')) {
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', 'attachment; filename="reporte.csv"');
      return 'id,nombre\n1,Ana';
    }
    return {
      service: name,
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body ?? null,
    };
  });

  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { app, url: `http://127.0.0.1:${port}`, calls };
};

const UNREACHABLE = 'http://127.0.0.1:1';

let app: FastifyInstance;
let identity: Upstream;
let workers: Upstream;
let attendance: Upstream;

const config: ServiceConfig = {
  name: 'gateway',
  env: 'test',
  host: '127.0.0.1',
  port: 0,
  jwtSecret: TEST_JWT_SECRET,
  jwtIssuer: 'controlpro-identity',
  jwtExpiresIn: '1h',
  internalToken: TEST_INTERNAL_TOKEN,
  corsOrigin: '*',
  serviceUrls: {},
  logLevel: 'silent',
};

const callsTo = (upstream: Upstream, path: string): UpstreamCall[] =>
  upstream.calls.filter((call) => (call.url.split('?')[0] ?? call.url) === path);

beforeAll(async () => {
  identity = await startUpstream('identity');
  workers = await startUpstream('workers');
  attendance = await startUpstream('attendance');
  config.serviceUrls = {
    identity: identity.url,
    workers: workers.url,
    attendance: attendance.url,
    absences: UNREACHABLE,
    calendar: UNREACHABLE,
    imports: UNREACHABLE,
    reports: UNREACHABLE,
    audit: UNREACHABLE,
  };
  app = await buildGateway(config, {
    logger: false,
    proxyTimeoutMs: 200,
    rateLimitMax: 1000,
    openApiTimeoutMs: 100,
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await Promise.all([identity.app.close(), workers.app.close(), attendance.app.close()]);
});

describe('gateway: rutas públicas y autenticación', () => {
  it('expone salud y disponibilidad sin token', async () => {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok', service: 'gateway' });

    const ready = await app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ status: 'ready', service: 'gateway' });
  });

  it('permite login y refresh sin token y los enruta a identity', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', password: 'secreto' },
    });
    expect(login.statusCode).toBe(200);
    expect(login.json()).toMatchObject({ service: 'identity' });
    const [call] = callsTo(identity, '/api/v1/auth/login');
    expect(call?.headers['x-internal-token']).toBe(TEST_INTERNAL_TOKEN);
    expect(call?.headers['x-user-id']).toBeUndefined();
    expect(call?.body).toEqual({ username: 'admin', password: 'secreto' });
  });

  it('rechaza rutas protegidas sin token o con token inválido', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/v1/workers' });
    expect(missing.statusCode).toBe(401);
    expect(missing.json().error.code).toBe('UNAUTHORIZED');

    const invalid = await app.inject({
      method: 'GET',
      url: '/api/v1/workers',
      headers: { authorization: 'Bearer no-es-un-jwt' },
    });
    expect(invalid.statusCode).toBe(401);
  });

  it('enruta según el prefijo y propaga la identidad firmada', async () => {
    const viewer = testUser({ role: 'VIEWER', departmentIds: [] });
    const token = await signTestToken(viewer);
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/workers?page=2',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ service: 'workers', url: '/api/v1/workers?page=2' });
    const [call] = callsTo(workers, '/api/v1/workers');
    expect(call?.headers['x-user-id']).toBe(viewer.id);
    expect(call?.headers['x-user-role']).toBe('VIEWER');
    expect(call?.headers['x-user-username']).toBe(viewer.username);
    expect(String(call?.headers['x-user-permissions'])).toContain('workers:read');
  });

  it('ignora cabeceras de identidad falsificadas por el cliente', async () => {
    const supervisor = testUser({ role: 'SUPERVISOR', departmentIds: ['dep-1'] });
    const token = await signTestToken(supervisor);
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance',
      headers: {
        authorization: `Bearer ${token}`,
        'x-user-id': 'atacante',
        'x-user-role': 'ADMIN',
        'x-internal-token': 'token-falso',
      },
    });
    expect(response.statusCode).toBe(200);
    const [call] = callsTo(attendance, '/api/v1/attendance');
    expect(call?.headers['x-user-id']).toBe(supervisor.id);
    expect(call?.headers['x-user-role']).toBe('SUPERVISOR');
    expect(call?.headers['x-internal-token']).toBe(TEST_INTERNAL_TOKEN);
    expect(call?.headers['x-user-departments']).toBe('dep-1');
  });

  it('reenvía cuerpo y query string sin reinterpretarlos', async () => {
    const admin = testUser({ role: 'ADMIN' });
    const token = await signTestToken(admin);
    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/attendance/abc?dryRun=1',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { status: 'AT', lateMinutes: 12 },
    });
    expect(response.statusCode).toBe(200);
    const [call] = callsTo(attendance, '/api/v1/attendance/abc');
    expect(call?.method).toBe('PUT');
    expect(call?.url).toBe('/api/v1/attendance/abc?dryRun=1');
    expect(call?.body).toEqual({ status: 'AT', lateMinutes: 12 });
  });

  it('propaga la correlación recibida o genera una nueva', async () => {
    const token = await signTestToken();
    const provided = await app.inject({
      method: 'GET',
      url: '/api/v1/workers',
      headers: { authorization: `Bearer ${token}`, 'x-correlation-id': 'corr-123' },
    });
    expect(provided.headers['x-correlation-id']).toBe('corr-123');
    const last = callsTo(workers, '/api/v1/workers').at(-1);
    expect(last?.headers['x-correlation-id']).toBe('corr-123');

    const generated = await app.inject({
      method: 'GET',
      url: '/api/v1/workers',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(generated.headers['x-correlation-id']).toBeTruthy();
  });
});

describe('gateway: errores y límites', () => {
  it('no expone rutas internas ni rutas desconocidas', async () => {
    const token = await signTestToken();
    const internal = await app.inject({
      method: 'GET',
      url: '/internal/workers',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(internal.statusCode).toBe(404);

    const unknown = await app.inject({
      method: 'GET',
      url: '/api/v1/desconocido',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('devuelve 502 cuando el servicio no está disponible', async () => {
    const token = await signTestToken();
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/imports',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe('BAD_GATEWAY');
  });

  it('devuelve 504 cuando el servicio excede el tiempo de espera', async () => {
    const token = await signTestToken();
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/workers/slow',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(504);
    expect(response.json().error.code).toBe('GATEWAY_TIMEOUT');
  });

  it('conserva el estado y el cuerpo de error del servicio', async () => {
    const token = await signTestToken();
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/workers/fail',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(500);
    expect(response.json().error.code).toBe('UPSTREAM_FAILURE');
  });

  it('conserva cabeceras de descarga', async () => {
    const token = await signTestToken();
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/workers/download',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-disposition']).toContain('reporte.csv');
    expect(response.body).toContain('Ana');
  });
});

describe('gateway: documentación y rate limit', () => {
  it('agrega los OpenAPI de los servicios disponibles y omite los internos', async () => {
    const response = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(response.statusCode).toBe(200);
    const spec = response.json();
    expect(spec.info.title).toBe('ControlPro Cambiaso API');
    expect(spec.paths['/api/v1/identity/ping']).toBeDefined();
    expect(spec.paths['/api/v1/workers/ping']).toBeDefined();
    expect(spec.paths['/api/v1/attendance/ping']).toBeDefined();
    expect(spec.paths['/internal/secret']).toBeUndefined();
    expect(spec.components.schemas.identity_Ping).toBeDefined();
    expect(spec.components.schemas.workers_Ping).toBeDefined();
  });

  it('sirve la interfaz Swagger', async () => {
    const response = await app.inject({ method: 'GET', url: '/docs' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
  });

  it('limita solicitudes excesivas con 429', async () => {
    const limited = await buildGateway(config, {
      logger: false,
      rateLimitMax: 2,
      openApiTimeoutMs: 50,
    });
    try {
      expect((await limited.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
      expect((await limited.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
      const blocked = await limited.inject({ method: 'GET', url: '/health' });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('RATE_LIMITED');
    } finally {
      await limited.close();
    }
  });
});
