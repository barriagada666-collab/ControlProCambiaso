import { describe, expect, it } from 'vitest';
import { getRecentLogs, logEvent } from './logger';

describe('logger', () => {
  it('registra eventos estructurados y redacta claves sensibles', () => {
    logEvent('info', 'test', 'authCheck', 'Evento de prueba', {
      token: 'jwt-super-secreto',
      password: '123',
      durationMs: 12.5,
    });
    const logs = getRecentLogs();
    const last = logs[logs.length - 1];
    expect(last.module).toBe('test');
    expect(last.operation).toBe('authCheck');
    expect(last.context?.token).toBe('[REDACTED]');
    expect(last.context?.password).toBe('[REDACTED]');
    expect(last.context?.durationMs).toBe(12.5);
  });
});
