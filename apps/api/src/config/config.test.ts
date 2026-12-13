import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const validEnv = {
  NODE_ENV: 'production',
  PORT: '10000',
  CORS_ALLOWED_ORIGINS: 'https://voyager-web.onrender.com, https://example.org',
  TRUST_PROXY_HOPS: '3',
  LOG_LEVEL: 'info',
  RENDER_GIT_COMMIT: 'abc1234',
};

describe('loadConfig', () => {
  it('reads a complete environment into typed config', () => {
    expect(loadConfig(validEnv)).toEqual({
      nodeEnv: 'production',
      port: 10000,
      corsAllowedOrigins: ['https://voyager-web.onrender.com', 'https://example.org'],
      trustProxyHops: 3,
      logLevel: 'info',
      version: 'abc1234',
    });
  });

  it('applies defaults for optional variables', () => {
    const config = loadConfig({ CORS_ALLOWED_ORIGINS: 'http://localhost:4200' });
    expect(config).toMatchObject({
      nodeEnv: 'development',
      port: 3000,
      trustProxyHops: 0,
      logLevel: 'info',
      version: 'dev',
    });
  });

  it('prefers GIT_SHA over RENDER_GIT_COMMIT for the version', () => {
    expect(loadConfig({ ...validEnv, GIT_SHA: 'def5678' }).version).toBe('def5678');
  });

  it('fails fast when CORS_ALLOWED_ORIGINS is missing', () => {
    expect(() => loadConfig({ ...validEnv, CORS_ALLOWED_ORIGINS: undefined })).toThrow(
      /CORS_ALLOWED_ORIGINS/,
    );
  });

  it('rejects an origin that is not an exact origin', () => {
    expect(() =>
      loadConfig({ ...validEnv, CORS_ALLOWED_ORIGINS: 'https://voyager-web.onrender.com/app' }),
    ).toThrow(/CORS_ALLOWED_ORIGINS/);
    expect(() => loadConfig({ ...validEnv, CORS_ALLOWED_ORIGINS: '*' })).toThrow(
      /CORS_ALLOWED_ORIGINS/,
    );
  });

  it('rejects a non-numeric PORT and an unknown LOG_LEVEL', () => {
    expect(() => loadConfig({ ...validEnv, PORT: 'eighty' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...validEnv, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});
