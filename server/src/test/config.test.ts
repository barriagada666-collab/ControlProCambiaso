import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';

describe('loadConfig', () => {
  it('usa valores por defecto', () => {
    const config = loadConfig({});
    expect(config.PORT).toBe(3001);
    expect(config.NODE_ENV).toBe('development');
    expect(config.APP_TIMEZONE).toBe('America/Santiago');
  });

  it('ignora variables vacías (Docker Compose)', () => {
    const config = loadConfig({ AUTH_JWKS_URL: '', AUTH_SECRET: '', PORT: '' });
    expect(config.AUTH_JWKS_URL).toBeUndefined();
    expect(config.AUTH_SECRET).toBeUndefined();
    expect(config.PORT).toBe(3001);
  });

  it('rechaza valores inválidos', () => {
    expect(() => loadConfig({ PORT: 'no-es-numero' })).toThrow(/Configuración inválida/);
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/Configuración inválida/);
    expect(() => loadConfig({ AUTH_JWKS_URL: 'no-es-url' })).toThrow(/Configuración inválida/);
  });

  it('exige configuración segura de autenticación en producción', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/AUTH_JWKS_URL/);
    expect(() => loadConfig({
      NODE_ENV: 'production',
      AUTH_SECRET: 'dev-only-secret-change-me-123456',
    })).toThrow(/AUTH_SECRET/);
    expect(() => loadConfig({
      NODE_ENV: 'production',
      AUTH_SECRET: 'secreto-corto-16',
    })).toThrow(/32 caracteres/);

    const ok = loadConfig({
      NODE_ENV: 'production',
      AUTH_JWKS_URL: 'https://sso.example.com/certs',
    });
    expect(ok.NODE_ENV).toBe('production');
  });
});
