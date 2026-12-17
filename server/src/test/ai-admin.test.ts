import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema.js';
import { decryptSecret, encryptSecret, maskSecret } from '../plugins/secretBox.js';
import { validateSubqEndpointUrl } from '../modules/ai/subqClient.js';
import { authHeaders, createTestContext, type TestContext } from './helpers.js';

let ctx: TestContext;
let mockServer: ReturnType<typeof createServer>;
let mockEndpoint = '';
let mockHandler: (req: IncomingMessage, body: string, res: ServerResponse) => void = (_req, _body, res) => {
  res.writeHead(404).end();
};

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

beforeAll(async () => {
  ctx = await createTestContext();
  mockServer = createServer(async (req, res) => {
    const body = await readBody(req);
    mockHandler(req, body, res);
  });
  await new Promise<void>(resolve => {
    mockServer.listen(0, '127.0.0.1', () => {
      const addr = mockServer.address() as AddressInfo;
      mockEndpoint = `http://127.0.0.1:${addr.port}/v1`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>(resolve => mockServer.close(() => resolve()));
  await ctx.close();
});

beforeEach(async () => {
  await ctx.reset();
});

describe('cifrado de secretos (secretBox)', () => {
  it('cifra, descifra y enmascara API Keys sin exponer texto plano', () => {
    const secret = 'master-secret-controlpro-2026';
    const rawKey = 'subq_live_abcdef1234567890';
    const encrypted = encryptSecret(rawKey, secret);
    expect(encrypted).not.toContain(rawKey);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(decryptSecret(encrypted, secret)).toBe(rawKey);
    expect(maskSecret(rawKey)).toBe('subq••••••••7890');
    expect(() => decryptSecret('formato-malo', secret)).toThrow();
  });
});

describe('secciones con color único', () => {
  it('asigna color distinto automáticamente y permite actualizar color y nombre en cascada', async () => {
    const admin = await authHeaders('ADMIN');
    const s1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/sections',
      headers: admin,
      payload: { name: 'Extrusión' },
    });
    expect(s1.statusCode).toBe(201);
    expect(s1.json<{ color: string }>().color).toBe('#0284c7');

    const s2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/sections',
      headers: admin,
      payload: { name: 'Sellado' },
    });
    expect(s2.statusCode).toBe(201);
    expect(s2.json<{ color: string }>().color).toBe('#7c3aed');

    const custom = await ctx.app.inject({
      method: 'POST',
      url: '/api/sections',
      headers: admin,
      payload: { name: 'Calidad' },
    });
    expect(custom.statusCode).toBe(201);
    const created = custom.json<{ id: string; color: string }>();
    expect(created.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(['#0284c7', '#7c3aed']).not.toContain(created.color);

    const patchColor = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/sections/${created.id}`,
      headers: admin,
      payload: { color: '#0f766e' },
    });
    expect(patchColor.statusCode).toBe(200);
    expect(patchColor.json<{ color: string }>().color).toBe('#0f766e');
  });
});

describe('administración de usuarios y parámetros', () => {
  it('restringe /api/users al rol ADMIN y protege al último administrador activo', async () => {
    const sup = await authHeaders('SUPERVISOR');
    const viewer = await authHeaders('VIEWER');
    const admin = await authHeaders('ADMIN');

    expect((await ctx.app.inject({ method: 'GET', url: '/api/users', headers: sup })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/users', headers: viewer })).statusCode).toBe(403);

    const listRes = await ctx.app.inject({ method: 'GET', url: '/api/users', headers: admin });
    expect(listRes.statusCode).toBe(200);
    const initial = listRes.json<Array<{ id: string; role: string; username: string }>>();
    const soleAdmin = initial.find(u => u.role === 'ADMIN');
    expect(soleAdmin).toBeDefined();

    const blockToggle = await ctx.app.inject({
      method: 'POST',
      url: `/api/users/${soleAdmin!.id}/toggle`,
      headers: admin,
    });
    expect(blockToggle.statusCode).toBe(400);

    const createdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: admin,
      payload: { username: 'jefe.turno', name: 'Jefe de Turno', role: 'SUPERVISOR', active: true },
    });
    expect(createdRes.statusCode).toBe(201);
    const createdId = createdRes.json<{ id: string }>().id;

    const toggled = await ctx.app.inject({
      method: 'POST',
      url: `/api/users/${createdId}/toggle`,
      headers: admin,
    });
    expect(toggled.statusCode).toBe(200);
    expect(toggled.json<{ active: boolean }>().active).toBe(false);
  });

  it('persiste motivos, parámetros y matriz de permisos conservando acceso ADMIN', async () => {
    const admin = await authHeaders('ADMIN');
    const sup = await authHeaders('SUPERVISOR');
    const viewer = await authHeaders('VIEWER');

    const r1 = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parameters/reasons',
      headers: sup,
      payload: ['Permiso sindical', 'Control médico'],
    });
    expect(r1.statusCode).toBe(200);

    const rForbidden = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parameters/system',
      headers: sup,
      payload: {
        minAttendanceThreshold: 0.9,
        maxConsecutiveAbsences: 2,
        workingDays: [1, 2, 3, 4, 5],
        defaultShift: 'Mañana',
      },
    });
    expect(rForbidden.statusCode).toBe(403);

    const permsRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/parameters/rolePermissions',
      headers: admin,
      payload: {
        ADMIN: ['inicio'],
        SUPERVISOR: ['inicio', 'calendario', 'trabajadores'],
        VIEWER: ['inicio', 'informes'],
      },
    });
    expect(permsRes.statusCode).toBe(200);
    expect(permsRes.json<{ rolePermissions: { ADMIN: string[] } }>().rolePermissions.ADMIN).toContain('administracion');

    const allParams = await ctx.app.inject({ method: 'GET', url: '/api/parameters', headers: viewer });
    expect(allParams.statusCode).toBe(200);
    expect(allParams.json<{ reasons: string[] }>().reasons).toEqual(['Permiso sindical', 'Control médico']);
  });
});

describe('integración real SubQ Savant 1.4', () => {
  it('cifra API Key, valida permisos, prueba 200/401/429/timeout y parsea texto real con JSON', async () => {
    const admin = await authHeaders('ADMIN');
    const sup = await authHeaders('SUPERVISOR');
    const viewer = await authHeaders('VIEWER');

    const rawSecretKey = 'subq_test_secret_token_987654';
    expect((await ctx.app.inject({ method: 'GET', url: '/api/ai/config', headers: sup })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/ai/status', headers: viewer })).statusCode).toBe(403);

    // 1) Guardar API Key cifrada
    const saveRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/ai/config',
      headers: admin,
      payload: {
        apiKey: rawSecretKey,
        model: 'subq-savant-1.4',
        endpointUrl: mockEndpoint,
        enabled: true,
      },
    });
    expect(saveRes.statusCode).toBe(200);
    const savedBody = saveRes.json<Record<string, unknown>>();
    expect(savedBody.hasApiKey).toBe(true);
    expect(savedBody.keyHint).toBe('subq••••••••7654');
    expect(JSON.stringify(savedBody)).not.toContain(rawSecretKey);

    const db = drizzle(ctx.client, { schema });
    const [dbRow] = await db.select().from(schema.aiIntegrations).where(eq(schema.aiIntegrations.provider, 'subq'));
    expect(dbRow?.encryptedApiKey).toBeTruthy();
    expect(dbRow?.encryptedApiKey).not.toContain(rawSecretKey);

    // 2) Prueba exitosa real 200 (GET /models + POST /chat/completions con parámetros oficiales SubQ)
    let seenModel = '';
    let seenAuth = '';
    let seenBodies: Array<Record<string, unknown>> = [];
    mockHandler = (req, body, res) => {
      seenAuth = String(req.headers.authorization ?? '');
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'subq-savant-1.4' }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        seenBodies.push(parsed);
        seenModel = String(parsed.model ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: '```json\n{"records":[{"workerName":"Jonathan Fernández","rut":"18.031.944-1","section":"Sellado","date":"2026-11-02","dateStart":"2026-11-02","dateEnd":"2026-11-02","typeCode":"LICENSE","typeName":"Licencia médica","status":"LICENSE","reason":"Licencia médica","observations":"L / M","documentRef":"","missingInfo":[],"confidence":0.97}],"warnings":[]}\n```',
            },
          }],
          usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
        }));
        return;
      }
      res.writeHead(404).end();
    };

    const testOk = await ctx.app.inject({ method: 'POST', url: '/api/ai/test', headers: admin, payload: {} });
    expect(testOk.statusCode).toBe(200);
    expect(testOk.json()).toMatchObject({ ok: true, status: 'CONNECTED', model: 'subq-savant-1.4', modelAvailable: true });
    expect(seenAuth).toBe(`Bearer ${rawSecretKey}`);
    expect(seenModel).toBe('subq-savant-1.4');
    expect(seenBodies[0]).toMatchObject({ model: 'subq-savant-1.4', temperature: 1, reasoning_effort: 'low' });
    expect(seenBodies[0]).not.toHaveProperty('max_tokens');
    expect(seenBodies[0]).not.toHaveProperty('max_completion_tokens');

    // 3) Parse real con /api/ai/parse como SUPERVISOR (incluye response_format json_object oficial)
    await ctx.app.inject({ method: 'POST', url: '/api/sections', headers: admin, payload: { name: 'Sellado' } });
    const parseRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/ai/parse',
      headers: sup,
      payload: { text: '02-11-2026 Jonathan Fernández 18.031.944-1 L / M', referenceYear: 2026 },
    });
    expect(parseRes.statusCode).toBe(200);
    expect(seenBodies[1]).toMatchObject({
      model: 'subq-savant-1.4',
      temperature: 1,
      reasoning_effort: 'low',
      response_format: {
        type: 'json_object',
      },
    });
    const parseJson = parseRes.json<{
      engine: string;
      model: string;
      promptChars: number;
      cached?: boolean;
      usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
      records: Array<{ rut: string; status: string }>;
    }>();
    expect(parseJson.engine).toBe('subq');
    expect(parseJson.model).toBe('subq-savant-1.4');
    expect(parseJson.promptChars).toBeGreaterThan(100);
    expect(parseJson.cached).toBe(false);
    expect(parseJson.usage?.totalTokens).toBe(180);
    expect(parseJson.records).toHaveLength(1);
    expect(parseJson.records[0]?.status).toBe('LICENSE');

    // 3a) Segunda llamada idéntica reutiliza caché acotada de SubQ sin invocar endpoint remoto
    const seenBeforeCache = seenBodies.length;
    const parseCachedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/ai/parse',
      headers: sup,
      payload: { text: '02-11-2026 Jonathan Fernández 18.031.944-1 L / M', referenceYear: 2026 },
    });
    expect(parseCachedRes.statusCode).toBe(200);
    expect(parseCachedRes.json<{ cached?: boolean }>().cached).toBe(true);
    expect(seenBodies.length).toBe(seenBeforeCache);

    // 3b) Formato compacto rows + codeMap para máxima velocidad
    mockHandler = (_req, _body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              codeMap: { L: 'LIC', VA: 'VAC' },
              rows: [['Jonathan Fernández', '18.031.944-1', 'Sellado', '2026-11-03', '2026-11-04', 'L/C', 'Licencia', 'OK', 'MANANA', 'A']],
              warnings: [],
            }),
          },
        }],
      }));
    };
    const compactRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/ai/parse',
      headers: sup,
      payload: { text: '[MODO_NORMALIZACION_TABULAR_CSV]\nCODIGOS_CELDA_CSV:\nL,5,Hoja1', referenceYear: 2026 },
    });
    expect(compactRes.statusCode).toBe(200);
    const compactJson = compactRes.json<{ codeMap: Record<string, string>; records: Array<{ typeCode: string; status: string }> }>();
    expect(compactJson.codeMap).toEqual({ L: 'LIC', VA: 'VAC' });
    expect(compactJson.records[0]).toMatchObject({ typeCode: 'LIC', status: 'LICENSE' });

    // 4) Manejo real de error 401 sin filtrar API Key
    mockHandler = (_req, _body, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `Invalid key ${rawSecretKey}` } }));
    };
    const test401 = await ctx.app.inject({ method: 'POST', url: '/api/ai/test', headers: admin, payload: {} });
    expect(test401.statusCode).toBe(200);
    expect(test401.json()).toMatchObject({ ok: false, status: 'AUTH_ERROR', httpStatus: 401 });
    expect(test401.json<{ message: string }>().message).not.toContain(rawSecretKey);

    // 5) Manejo real de límite 429
    mockHandler = (_req, _body, res) => {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } }));
    };
    const test429 = await ctx.app.inject({ method: 'POST', url: '/api/ai/test', headers: admin, payload: {} });
    expect(test429.json()).toMatchObject({ ok: false, status: 'RATE_LIMIT', httpStatus: 429 });

    // 6) Manejo real de timeout
    mockHandler = (_req, _body, res) => {
      setTimeout(() => {
        if (!res.writableEnded) res.writeHead(200).end('{}');
      }, 450);
    };
    const testTimeout = await ctx.app.inject({
      method: 'POST',
      url: '/api/ai/test',
      headers: admin,
      payload: { timeoutMs: 120 },
    });
    expect(testTimeout.json()).toMatchObject({ ok: false, status: 'TIMEOUT' });

    // 7) Eliminar configuración
    const delRes = await ctx.app.inject({ method: 'DELETE', url: '/api/ai/config', headers: admin });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toMatchObject({ hasApiKey: false, keyHint: null, lastStatus: 'UNCONFIGURED' });
  });

  it('refuerza seguridad: SSRF bloqueado, revocación inmediata en app_users y privacidad para VIEWER', async () => {
    expect(() => validateSubqEndpointUrl('https://100.64.1.10/v1', false)).toThrow();
    expect(() => validateSubqEndpointUrl('https://localhost/v1', false)).toThrow();
    expect(() => validateSubqEndpointUrl('https://metadata.google.internal/v1', false)).toThrow();
    expect(validateSubqEndpointUrl('https://api.subq.ai/v1', false)).toBe('https://api.subq.ai/v1');

    const admin = await authHeaders('ADMIN');
    const viewer = await authHeaders('VIEWER');

    // VIEWER no accede a lotes de importación ni logs internos de auditoría
    const impViewer = await ctx.app.inject({ method: 'GET', url: '/api/imports', headers: viewer });
    expect(impViewer.statusCode).toBe(403);

    const planViewer = await ctx.app.inject({ method: 'GET', url: '/api/planning/bootstrap', headers: viewer });
    expect(planViewer.statusCode).toBe(200);
    expect(planViewer.json<{ auditLogs: unknown[] }>().auditLogs).toEqual([]);

    // Crear y luego desactivar usuario supervisor revoca su acceso de inmediato aunque conserve JWT válido
    const createSup = await ctx.app.inject({
      method: 'POST',
      url: '/api/users',
      headers: admin,
      payload: { username: 'sup.revocado', name: 'Sup Revocado', role: 'SUPERVISOR', active: true },
    });
    expect(createSup.statusCode).toBe(201);
    const supId = createSup.json<{ id: string }>().id;

    const loginSup = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/dev-login',
      payload: { role: 'SUPERVISOR', username: 'sup.revocado' },
    });
    const supTokenHeaders = { authorization: `Bearer ${loginSup.json<{ token: string }>().token}` };
    expect((await ctx.app.inject({ method: 'GET', url: '/api/sections', headers: supTokenHeaders })).statusCode).toBe(200);

    await ctx.app.inject({ method: 'POST', url: `/api/users/${supId}/toggle`, headers: admin });
    const afterRevoke = await ctx.app.inject({ method: 'GET', url: '/api/sections', headers: supTokenHeaders });
    expect(afterRevoke.statusCode).toBe(401);

    // Exportación auditada y consolidada en configurationAuditLogs
    const expAudit = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/audit/export',
      headers: admin,
      payload: { format: 'PDF', module: 'CartaGantt', scope: 'Extrusión', fileName: 'Carta_Gantt_2026-11.pdf', rowCount: 29 },
    });
    expect(expAudit.statusCode).toBe(201);

    const auditView = await ctx.app.inject({ method: 'GET', url: '/api/admin/audit', headers: admin });
    expect(auditView.statusCode).toBe(200);
    const auditBody = auditView.json<{ configChanges: Array<{ entityType: string; action: string }> }>();
    expect(auditBody.configChanges.some(c => c.entityType === 'EXPORT' && c.action === 'EXPORT_PDF')).toBe(true);
    expect(auditBody.configChanges.some(c => c.entityType === 'USER' && c.action === 'DEACTIVATE')).toBe(true);
  });
});
