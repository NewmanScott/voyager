import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const validEnv = {
  NODE_ENV: 'production',
  PORT: '10000',
  CORS_ALLOWED_ORIGINS: 'https://voyager-web.onrender.com, https://example.org',
  TRUST_PROXY_HOPS: '3',
  LOG_LEVEL: 'info',
  RENDER_GIT_COMMIT: 'abc1234',
  TRACE_TIMEOUT_MS: '45000',
  TRACE_TTL_SECONDS: '300',
  RENDER_EXTERNAL_HOSTNAME: 'voyager-api-6zan.onrender.com',
  TRACE_SOURCE: 'globalping',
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
      traceTimeoutMs: 45000,
      traceTtlMs: 300_000,
      apiHostname: 'voyager-api-6zan.onrender.com',
      traceSource: 'globalping',
    });
  });

  it('applies defaults for optional variables', () => {
    const config = loadConfig({ CORS_ALLOWED_ORIGINS: 'http://localhost:4200' });
    expect(config).toMatchObject({
      nodeEnv: 'development',
      port: 3000,
      trustProxyHops: 3,
      logLevel: 'info',
      version: 'dev',
      traceTimeoutMs: 60_000,
      traceTtlMs: 600_000,
      apiHostname: null,
      traceSource: 'globalping',
    });
  });

  it('refuses a TRACE_SOURCE it does not know', () => {
    expect(() => loadConfig({ ...validEnv, TRACE_SOURCE: 'local' })).toThrow(/TRACE_SOURCE/);
  });

  it('accepts the fake Trace Source outside production', () => {
    for (const NODE_ENV of ['development', 'test']) {
      expect(loadConfig({ ...validEnv, NODE_ENV, TRACE_SOURCE: 'fake' }).traceSource, NODE_ENV).toBe('fake');
    }
  });

  it('refuses the fake Trace Source in production, where it would misrepresent every Route', () => {
    expect(() => loadConfig({ ...validEnv, NODE_ENV: 'production', TRACE_SOURCE: 'fake' })).toThrow(/TRACE_SOURCE/);
  });

  it("prefers API_HOSTNAME over RENDER_EXTERNAL_HOSTNAME for the API's own hostname", () => {
    expect(loadConfig({ ...validEnv, API_HOSTNAME: 'API.Voyager.example' }).apiHostname).toBe('api.voyager.example');
  });

  it('rejects an API_HOSTNAME that is not a bare hostname', () => {
    for (const value of ['https://api.voyager.example', 'api.voyager.example:443', 'api.voyager.example/path', 'bad host']) {
      expect(() => loadConfig({ ...validEnv, API_HOSTNAME: value }), value).toThrow(/API_HOSTNAME/);
    }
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

  it('rejects a Trace timeout or time-to-live that is not a positive whole number', () => {
    expect(() => loadConfig({ ...validEnv, TRACE_TIMEOUT_MS: '0' })).toThrow(/TRACE_TIMEOUT_MS/);
    expect(() => loadConfig({ ...validEnv, TRACE_TTL_SECONDS: 'ten' })).toThrow(/TRACE_TTL_SECONDS/);
  });
});
