import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import type { AppDb } from '../../db/client.js';
import { aiIntegrations, attendanceTypes, sections, workers, type AiIntegrationRow } from '../../db/schema.js';
import { requireRole } from '../../plugins/auth.js';
import { badRequest, HttpError } from '../../plugins/errors.js';
import { decryptSecret, encryptSecret, maskSecret } from '../../plugins/secretBox.js';
import { appendConfigAudit } from '../schedules/repository.js';
import {
  analyzeAttendanceTextWithSubq,
  SUBQ_DEFAULT_ENDPOINT,
  SUBQ_DEFAULT_MODEL,
  SubqApiError,
  testSubqConnection,
  validateSubqEndpointUrl,
} from './subqClient.js';

const AI_PROVIDER = 'subq';

const updateAiConfigSchema = z.object({
  apiKey: z.string().trim().min(6, 'La API Key debe tener al menos 6 caracteres.').max(512).optional(),
  model: z.string().trim().min(3).max(80).optional(),
  endpointUrl: z.string().trim().url('URL de endpoint inválida.').max(255).optional(),
  enabled: z.boolean().optional(),
}).strict();

const testAiSchema = z.object({
  apiKey: z.string().trim().min(6).max(512).optional(),
  model: z.string().trim().min(3).max(80).optional(),
  endpointUrl: z.string().trim().url().max(255).optional(),
  timeoutMs: z.number().int().min(100).max(90_000).optional(),
}).strict().default({});

const parseAiSchema = z.object({
  text: z.string().trim().min(4, 'Ingresa texto o contenido para analizar con SubQ Savant 1.4.').max(60_000),
  sourceType: z.string().trim().max(30).default('OUTLOOK_TEXT'),
  sourceName: z.string().trim().max(200).default('Pegado Outlook'),
  referenceYear: z.number().int().min(2000).max(2100).optional(),
  timeoutMs: z.number().int().min(200).max(180_000).optional(),
}).strict();

const resolveMasterSecret = (config: AppConfig): string => {
  const secret =
    config.AI_ENCRYPTION_SECRET ??
    config.AUTH_SECRET ??
    process.env.AI_ENCRYPTION_SECRET ??
    process.env.AUTH_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (config.NODE_ENV === 'production') {
    throw badRequest('AI_ENCRYPTION_SECRET o AUTH_SECRET es obligatorio en producción para cifrar API Keys.');
  }
  return 'controlpro-local-dev-ai-secret-v1';
};

const toSafeView = (row?: AiIntegrationRow) => ({
  provider: row?.provider ?? AI_PROVIDER,
  model: row?.model ?? SUBQ_DEFAULT_MODEL,
  endpointUrl: row?.endpointUrl ?? SUBQ_DEFAULT_ENDPOINT,
  enabled: row?.enabled ?? true,
  hasApiKey: Boolean(row?.encryptedApiKey),
  keyHint: row?.keyHint ?? null,
  lastStatus: row?.lastStatus ?? 'UNCONFIGURED',
  lastLatencyMs: row?.lastLatencyMs ?? null,
  lastTestedAt: row?.lastTestedAt?.toISOString() ?? null,
  lastError: row?.lastError ?? null,
  updatedAt: row?.updatedAt?.toISOString() ?? null,
  updatedBy: row?.updatedBy ?? null,
});

const ensureSubqRow = async (db: AppDb): Promise<AiIntegrationRow> => {
  const [existing] = await db
    .select()
    .from(aiIntegrations)
    .where(eq(aiIntegrations.provider, AI_PROVIDER))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(aiIntegrations)
    .values({
      provider: AI_PROVIDER,
      model: SUBQ_DEFAULT_MODEL,
      endpointUrl: SUBQ_DEFAULT_ENDPOINT,
      enabled: true,
      lastStatus: 'UNCONFIGURED',
      updatedBy: 'system',
    })
    .returning();
  if (!created) throw new Error('No se pudo inicializar configuración de SubQ.');
  return created;
};

export const registerAiRoutes = (app: FastifyInstance, db: AppDb, config: AppConfig): void => {
  const allowLocalInTest = config.NODE_ENV === 'test';
  const masterSecret = resolveMasterSecret(config);

  /** Estado seguro para Supervisor / Admin al abrir el Importador Inteligente. */
  app.get('/api/ai/status', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async () => {
    const row = await ensureSubqRow(db);
    return toSafeView(row);
  });

  /** Detalle completo de configuración (sin revelar jamás la API Key). Solo ADMIN. */
  app.get('/api/ai/config', { preHandler: requireRole('ADMIN') }, async () => {
    const row = await ensureSubqRow(db);
    return toSafeView(row);
  });

  /** Guardar o reemplazar API Key cifrada y parámetros de SubQ Savant 1.4. Solo ADMIN. */
  app.put('/api/ai/config', { preHandler: requireRole('ADMIN') }, async request => {
    const input = updateAiConfigSchema.parse(request.body);
    const current = await ensureSubqRow(db);

    let normalizedEndpoint = current.endpointUrl;
    if (input.endpointUrl !== undefined) {
      try {
        normalizedEndpoint = validateSubqEndpointUrl(input.endpointUrl, allowLocalInTest);
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message : 'Endpoint SubQ inválido.');
      }
    }

    const patch: Partial<typeof aiIntegrations.$inferInsert> = {
      model: input.model ?? current.model,
      endpointUrl: normalizedEndpoint,
      enabled: input.enabled ?? current.enabled,
      updatedAt: new Date(),
      updatedBy: request.user?.username ?? 'admin',
    };

    if (input.apiKey !== undefined) {
      patch.encryptedApiKey = encryptSecret(input.apiKey, masterSecret);
      patch.keyHint = maskSecret(input.apiKey);
      patch.lastStatus = 'PENDING_TEST';
      patch.lastError = null;
    }

    const [updated] = await db
      .update(aiIntegrations)
      .set(patch)
      .where(eq(aiIntegrations.provider, AI_PROVIDER))
      .returning();

    await appendConfigAudit(db, {
      entityType: 'AI_CONFIG',
      entityId: AI_PROVIDER,
      action: 'UPDATE',
      previousConfig: { model: current.model, endpointUrl: current.endpointUrl, enabled: current.enabled, hasApiKey: Boolean(current.encryptedApiKey) },
      newConfig: { model: updated?.model, endpointUrl: updated?.endpointUrl, enabled: updated?.enabled, apiKeyUpdated: input.apiKey !== undefined },
      changedBy: request.user?.username ?? 'admin',
      reason: 'Configuración SubQ Savant 1.4',
    });

    return toSafeView(updated);
  });

  /** Elimina la API Key almacenada y limpia estado/errores previos. Solo ADMIN. */
  app.delete('/api/ai/config', { preHandler: requireRole('ADMIN') }, async request => {
    const previous = await ensureSubqRow(db);
    const [updated] = await db
      .update(aiIntegrations)
      .set({
        encryptedApiKey: null,
        keyHint: null,
        lastStatus: 'UNCONFIGURED',
        lastLatencyMs: null,
        lastTestedAt: null,
        lastError: null,
        updatedAt: new Date(),
        updatedBy: request.user?.username ?? 'admin',
      })
      .where(eq(aiIntegrations.provider, AI_PROVIDER))
      .returning();

    await appendConfigAudit(db, {
      entityType: 'AI_CONFIG',
      entityId: AI_PROVIDER,
      action: 'DELETE',
      previousConfig: { model: previous.model, endpointUrl: previous.endpointUrl, hasApiKey: Boolean(previous.encryptedApiKey) },
      changedBy: request.user?.username ?? 'admin',
      reason: 'Eliminación de API Key SubQ',
    });

    return toSafeView(updated);
  });

  /** Ejecuta una prueba real contra SubQ Savant 1.4 y registra latencia/resultado. Solo ADMIN. */
  app.post('/api/ai/test', { preHandler: requireRole('ADMIN') }, async request => {
    const input = testAiSchema.parse(request.body ?? {});
    const row = await ensureSubqRow(db);

    let apiKeyToUse = input.apiKey;
    if (!apiKeyToUse) {
      if (!row.encryptedApiKey) {
        throw badRequest('No hay una API Key de SubQ guardada para probar.');
      }
      try {
        apiKeyToUse = decryptSecret(row.encryptedApiKey, masterSecret);
      } catch {
        throw badRequest('La API Key guardada no pudo descifrarse con el secreto activo; vuelve a ingresarla.');
      }
    }

    let targetEndpoint: string;
    try {
      targetEndpoint = validateSubqEndpointUrl(input.endpointUrl ?? row.endpointUrl, allowLocalInTest);
    } catch (err) {
      throw badRequest(err instanceof Error ? err.message : 'Endpoint SubQ inválido.');
    }

    if (!input.apiKey && input.endpointUrl && targetEndpoint !== row.endpointUrl.replace(/\/+$/, '')) {
      throw badRequest('Por seguridad, debes ingresar explícitamente la API Key al probar un endpoint distinto al guardado.');
    }

    const targetModel = input.model ?? row.model ?? SUBQ_DEFAULT_MODEL;
    const result = await testSubqConnection({
      apiKey: apiKeyToUse,
      endpointUrl: targetEndpoint,
      model: targetModel,
      timeoutMs: input.timeoutMs,
      allowLocalInTest,
    });

    const testedUsingStoredKey = !input.apiKey && Boolean(row.encryptedApiKey);
    if (testedUsingStoredKey || row.encryptedApiKey) {
      await db
        .update(aiIntegrations)
        .set({
          lastStatus: result.status,
          lastLatencyMs: result.latencyMs,
          lastTestedAt: new Date(result.checkedAt),
          lastError: result.ok ? null : result.message,
          updatedAt: new Date(),
          updatedBy: request.user?.username ?? 'admin',
        })
        .where(eq(aiIntegrations.provider, AI_PROVIDER));
    }

    return result;
  });

  /** Procesa contenido de Outlook o archivo extraído mediante SubQ Savant 1.4 real. */
  app.post('/api/ai/parse', { preHandler: requireRole('ADMIN', 'SUPERVISOR') }, async request => {
    const input = parseAiSchema.parse(request.body);
    const row = await ensureSubqRow(db);

    if (!row.enabled) {
      throw badRequest('La integración con SubQ Savant 1.4 está deshabilitada por el administrador.');
    }
    if (!row.encryptedApiKey) {
      throw badRequest('SubQ Savant 1.4 no tiene una API Key configurada. Configúrala en Administración → Inteligencia Artificial.');
    }

    let apiKey: string;
    try {
      apiKey = decryptSecret(row.encryptedApiKey, masterSecret);
    } catch {
      throw badRequest('No se pudo descifrar la API Key de SubQ. Reingrésala en Administración.');
    }

    const isTabularCsv = input.text.startsWith('[MODO_NORMALIZACION_TABULAR_CSV]');
    const [sectionRows, catalogRows, workerRows] = await Promise.all([
      db.select({ name: sections.name }).from(sections).orderBy(asc(sections.name)),
      db.select({
        code: attendanceTypes.code,
        name: attendanceTypes.name,
        shortCode: attendanceTypes.shortCode,
        baseStatus: attendanceTypes.baseStatus,
        category: attendanceTypes.category,
      })
        .from(attendanceTypes)
        .where(and(eq(attendanceTypes.active, true), eq(attendanceTypes.isHistorical, false)))
        .orderBy(asc(attendanceTypes.sortOrder)),
      isTabularCsv
        ? Promise.resolve([])
        : db.select({
            rut: workers.rut,
            name: workers.name,
            section: workers.section,
            scheduleCode: workers.scheduleCode,
            rotatingShiftCode: workers.rotatingShiftCode,
          })
            .from(workers)
            .where(eq(workers.active, true))
            .orderBy(asc(workers.name)),
    ]);

    const reqAbortController = new AbortController();
    const onReqClose = () => {
      if (!request.raw.complete || request.raw.destroyed) {
        reqAbortController.abort(new DOMException('Cliente cerró la solicitud', 'AbortError'));
      }
    };
    request.raw.once('close', onReqClose);
    const parseStartedAt = Date.now();

    try {
      const outcome = await analyzeAttendanceTextWithSubq({
        apiKey,
        endpointUrl: row.endpointUrl,
        model: row.model,
        timeoutMs: input.timeoutMs,
        allowLocalInTest,
        text: input.text,
        sections: sectionRows.map(s => s.name),
        catalog: catalogRows,
        workersHint: workerRows,
        referenceYear: input.referenceYear,
        signal: reqAbortController.signal,
      });

      await db
        .update(aiIntegrations)
        .set({
          lastStatus: 'CONNECTED',
          lastLatencyMs: outcome.cached ? row.lastLatencyMs : outcome.latencyMs,
          lastTestedAt: new Date(),
          lastError: null,
        })
        .where(eq(aiIntegrations.provider, AI_PROVIDER));

      request.log.info({
        requestId: request.id,
        module: 'ai',
        model: outcome.model,
        latencyMs: outcome.latencyMs,
        promptChars: outcome.promptChars,
        cached: Boolean(outcome.cached),
        usage: outcome.usage,
      }, 'SubQ parse completado');

      return {
        engine: 'subq',
        model: outcome.model,
        latencyMs: outcome.latencyMs,
        promptChars: outcome.promptChars,
        truncatedPrompt: outcome.truncatedPrompt,
        cached: outcome.cached,
        records: outcome.records,
        codeMap: outcome.codeMap,
        rawJson: outcome.rawJson,
        warnings: outcome.warnings,
        usage: outcome.usage,
      };
    } catch (error) {
      const failedLatencyMs = Date.now() - parseStartedAt;
      if (error instanceof SubqApiError) {
        await db
          .update(aiIntegrations)
          .set({
            lastStatus: error.connectionStatus,
            lastLatencyMs: failedLatencyMs,
            lastTestedAt: new Date(),
            lastError: error.message,
          })
          .where(eq(aiIntegrations.provider, AI_PROVIDER));
        throw new HttpError(error.httpStatus, error.message, {
          code: error.connectionStatus,
          upstreamStatus: error.upstreamStatus,
        });
      }
      await db
        .update(aiIntegrations)
        .set({
          lastStatus: 'ERROR',
          lastLatencyMs: failedLatencyMs,
          lastTestedAt: new Date(),
          lastError: error instanceof Error ? error.message.slice(0, 280) : 'Error interno SubQ',
        })
        .where(eq(aiIntegrations.provider, AI_PROVIDER));
      throw error;
    } finally {
      request.raw.removeListener('close', onReqClose);
    }
  });
};
