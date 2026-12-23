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
  HTTP_CHECK_TIMEOUT_MS: '8000',
  DELEGATION_PATH_TIMEOUT_MS: '15000',
  TRACE_TTL_SECONDS: '300',
  RENDER_EXTERNAL_HOSTNAME: 'voyager-api-6zan.onrender.com',
  TRACE_SOURCE: 'globalping',
  GEOLITE2_CITY_PATH: '/srv/geo/City.mmdb',
  GEOLITE2_ASN_PATH: '/srv/geo/ASN.mmdb',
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
      httpCheckTimeoutMs: 8000,
      delegationPathTimeoutMs: 15_000,
      traceTtlMs: 300_000,
      apiHostname: 'voyager-api-6zan.onrender.com',
      traceSource: 'globalping',
      fakeRecording: 'reachable',
      fakeDns: false,
      globalping: { apiUrl: 'https://api.globalping.io/v1', token: null, defaultProbeLocation: 'Virginia+US' },
      geolite: { cityPath: '/srv/geo/City.mmdb', asnPath: '/srv/geo/ASN.mmdb' },
      ipmap: { enabled: true },
      limits: { runningPerIp: 1, perIpPerMinute: 3, perIpPerHour: 20, perHour: 200, streamsPerIp: 3 },
      bodyLimitBytes: 4096,
      traceStoreCapacity: 500,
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
      httpCheckTimeoutMs: 10_000,
      delegationPathTimeoutMs: 20_000,
      traceTtlMs: 600_000,
      apiHostname: null,
      traceSource: 'globalping',
      fakeRecording: 'reachable',
      globalping: { apiUrl: 'https://api.globalping.io/v1', token: null, defaultProbeLocation: 'Virginia+US' },
      // Where the Docker image puts them (apps/api/Dockerfile).
      geolite: { cityPath: '/data/GeoLite2-City.mmdb', asnPath: '/data/GeoLite2-ASN.mmdb' },
      // RIPE IPmap places Hops unless switched off (#41).
      ipmap: { enabled: true },
      // The abuse limits of security.md §7 (#22).
      limits: { runningPerIp: 1, perIpPerMinute: 3, perIpPerHour: 20, perHour: 200, streamsPerIp: 3 },
      bodyLimitBytes: 4096,
      traceStoreCapacity: 500,
    });
  });

  it('reads the abuse limits, body limit and Trace store capacity', () => {
    const config = loadConfig({
      ...validEnv,
      LIMIT_TRACES_RUNNING_PER_IP: '2',
      LIMIT_TRACES_PER_IP_PER_MINUTE: '5',
      LIMIT_TRACES_PER_IP_PER_HOUR: '30',
      LIMIT_TRACES_PER_HOUR: '400',
      LIMIT_STREAMS_PER_IP: '4',
      BODY_LIMIT_BYTES: '8192',
      TRACE_STORE_CAPACITY: '1000',
    });
    expect(config.limits).toEqual({ runningPerIp: 2, perIpPerMinute: 5, perIpPerHour: 30, perHour: 400, streamsPerIp: 4 });
    expect(config.bodyLimitBytes).toBe(8192);
    expect(config.traceStoreCapacity).toBe(1000);
  });

  it('refuses a limit that is not a positive whole number', () => {
    for (const name of [
      'LIMIT_TRACES_RUNNING_PER_IP',
      'LIMIT_TRACES_PER_IP_PER_MINUTE',
      'LIMIT_TRACES_PER_IP_PER_HOUR',
      'LIMIT_TRACES_PER_HOUR',
      'LIMIT_STREAMS_PER_IP',
      'BODY_LIMIT_BYTES',
      'TRACE_STORE_CAPACITY',
    ]) {
      expect(() => loadConfig({ ...validEnv, [name]: '0' })).toThrow(new RegExp(name));
      expect(() => loadConfig({ ...validEnv, [name]: 'many' })).toThrow(new RegExp(name));
    }
  });

  it('switches RIPE IPmap off with IPMAP_ENABLED=false, with no code deployed', () => {
    expect(loadConfig({ ...validEnv, IPMAP_ENABLED: 'false' }).ipmap.enabled).toBe(false);
    expect(loadConfig({ ...validEnv, IPMAP_ENABLED: 'true' }).ipmap.enabled).toBe(true);
  });

  it('refuses an IPMAP_ENABLED that is not true or false', () => {
    expect(() => loadConfig({ ...validEnv, IPMAP_ENABLED: 'yes' })).toThrow(/IPMAP_ENABLED/);
  });

  it('refuses an empty GeoLite2 path', () => {
    expect(() => loadConfig({ ...validEnv, GEOLITE2_CITY_PATH: ' ' })).toThrow(/GEOLITE2_CITY_PATH/);
    expect(() => loadConfig({ ...validEnv, GEOLITE2_ASN_PATH: '' })).toThrow(/GEOLITE2_ASN_PATH/);
  });

  it('refuses a TRACE_SOURCE it does not know', () => {
    expect(() => loadConfig({ ...validEnv, TRACE_SOURCE: 'local' })).toThrow(/TRACE_SOURCE/);
  });

  it('accepts the fake Trace Source outside production', () => {
    for (const NODE_ENV of ['development', 'test']) {
      expect(loadConfig({ ...validEnv, NODE_ENV, TRACE_SOURCE: 'fake' }).traceSource, NODE_ENV).toBe('fake');
    }
  });

  it('reads FAKE_RECORDING, the recording the fake Trace Source plays back', () => {
    expect(loadConfig({ ...validEnv, NODE_ENV: 'development', TRACE_SOURCE: 'fake', FAKE_RECORDING: 'origin-doubtful' }).fakeRecording).toBe('origin-doubtful');
  });

  it('refuses a FAKE_RECORDING that is not a plain recording name', () => {
    expect(() => loadConfig({ ...validEnv, FAKE_RECORDING: '../../.env' })).toThrow(/FAKE_RECORDING/);
    expect(() => loadConfig({ ...validEnv, FAKE_RECORDING: '' })).toThrow(/FAKE_RECORDING/);
  });

  it('answers DNS from the recorded zone with FAKE_DNS=true, only beside the fake Trace Source', () => {
    expect(loadConfig({ ...validEnv, NODE_ENV: 'test', TRACE_SOURCE: 'fake', FAKE_DNS: 'true' }).fakeDns).toBe(true);
    expect(loadConfig({ ...validEnv, NODE_ENV: 'test', TRACE_SOURCE: 'fake' }).fakeDns).toBe(false);
    expect(() => loadConfig({ ...validEnv, NODE_ENV: 'test', FAKE_DNS: 'true' })).toThrow(/FAKE_DNS/);
    expect(() => loadConfig({ ...validEnv, NODE_ENV: 'test', TRACE_SOURCE: 'fake', FAKE_DNS: 'yes' })).toThrow(/FAKE_DNS/);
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

  it('rejects a Trace timeout, HTTP Check or Delegation Path time limit, or time-to-live that is not a positive whole number', () => {
    expect(() => loadConfig({ ...validEnv, TRACE_TIMEOUT_MS: '0' })).toThrow(/TRACE_TIMEOUT_MS/);
    expect(() => loadConfig({ ...validEnv, HTTP_CHECK_TIMEOUT_MS: '-1' })).toThrow(/HTTP_CHECK_TIMEOUT_MS/);
    expect(() => loadConfig({ ...validEnv, DELEGATION_PATH_TIMEOUT_MS: '0' })).toThrow(/DELEGATION_PATH_TIMEOUT_MS/);
    expect(() => loadConfig({ ...validEnv, DELEGATION_PATH_TIMEOUT_MS: '1.5' })).toThrow(/DELEGATION_PATH_TIMEOUT_MS/);
    expect(() => loadConfig({ ...validEnv, TRACE_TTL_SECONDS: 'ten' })).toThrow(/TRACE_TTL_SECONDS/);
  });

  it('reads the Globalping URL, token and default Probe location', () => {
    const config = loadConfig({
      ...validEnv,
      GLOBALPING_API_URL: 'https://globalping.example/v1/',
      GLOBALPING_TOKEN: 'secret-token',
      DEFAULT_PROBE_LOCATION: 'Frankfurt+DE',
    });
    expect(config.globalping).toEqual({
      apiUrl: 'https://globalping.example/v1',
      token: 'secret-token',
      defaultProbeLocation: 'Frankfurt+DE',
    });
  });

  it('treats an empty GLOBALPING_TOKEN, as .env.example has it, as no token', () => {
    expect(loadConfig({ ...validEnv, GLOBALPING_TOKEN: '' }).globalping.token).toBeNull();
  });

  it('rejects a GLOBALPING_API_URL that is not an http(s) URL', () => {
    expect(() => loadConfig({ ...validEnv, GLOBALPING_API_URL: 'globalping' })).toThrow(/GLOBALPING_API_URL/);
  });

  it('rejects a DEFAULT_PROBE_LOCATION with a comma, which matches no Probe (spike 0001)', () => {
    expect(() => loadConfig({ ...validEnv, DEFAULT_PROBE_LOCATION: 'Virginia, US' })).toThrow(/DEFAULT_PROBE_LOCATION/);
  });
});
