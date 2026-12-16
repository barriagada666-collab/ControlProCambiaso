import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config';

describe('loadConfig', () => {
  it('usa valores por defecto', () => {
    const config = loadConfig({});
    expect(config.PORT).toBe(3001);
    expect(config.NODE_ENV).toBe('development');
  });

  it('ignora variables vacías (Docker Compose)', () => {
    const config = loadConfig({ AUTH_JWKS_URL: '', AUTH_SECRET: '', PORT: '' });
    expect(config.AUTH_JWKS_URL).toBeUndefined();
    expect(config.AUTH_SECRET).toBeUndefined();
    expect(config.PORT).toBe(3001);
  });

  it('rechaza valores inválidos', () => {
    expect(() => loadConfig({ PORT: 'no-es-numero' })).toThrow(/Configuración inválida/);
    expect(() => loadConfig({ AUTH_JWKS_URL: 'no-es-url' })).toThrow(/Configuración inválida/);
  });
});
