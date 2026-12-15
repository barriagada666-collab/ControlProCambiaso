/** Cliente de auditoría: envía eventos al Audit Service sin bloquear la operación principal. */

export type AuditResult = 'OK' | 'ERROR';

export interface AuditEvent {
  userId?: string | null;
  username: string;
  role: string;
  module: string;
  action: string;
  entity: string;
  entityId?: string | null;
  result?: AuditResult;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  ip?: string | null;
  correlationId?: string | null;
  service?: string;
}

export interface AuditClient {
  record(event: AuditEvent): Promise<void>;
}

export const noopAuditClient: AuditClient = { record: async () => undefined };

export interface AuditClientOptions {
  url?: string;
  internalToken: string;
  service: string;
  timeoutMs?: number;
}

/**
 * Best effort: un fallo del servicio de auditoría se registra en consola pero
 * nunca revierte la operación de negocio ya confirmada.
 */
export const createAuditClient = (options: AuditClientOptions): AuditClient => ({
  async record(event: AuditEvent): Promise<void> {
    if (!options.url) return;
    try {
      const response = await fetch(`${options.url.replace(/\/$/, '')}/internal/audit`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': options.internalToken,
        },
        body: JSON.stringify({ ...event, service: options.service }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
      });
      if (!response.ok) {
        console.warn(`[audit] el servicio respondió ${response.status} al registrar ${event.action}`);
      }
    } catch (error) {
      console.warn(`[audit] no se pudo registrar ${event.action}:`, error instanceof Error ? error.message : error);
    }
  },
});
