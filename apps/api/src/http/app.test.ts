import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { HealthResponse } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import { composeApp } from '../compose.js';
import { GEOLITE_TEST_PATHS } from '../enrichment/fake-geolite.js';

const WEB_ORIGIN = 'https://voyager-web.onrender.com';

const config: Config = {
  nodeEnv: 'test',
  port: 0,
  corsAllowedOrigins: [WEB_ORIGIN],
  trustProxyHops: 3,
  logLevel: 'silent',
  version: '0123abcd',
  traceTimeoutMs: 60_000,
  httpCheckTimeoutMs: 10_000,
  delegationPathTimeoutMs: 20_000,
  traceTtlMs: 600_000,
  apiHostname: 'voyager-api.example.net',
  traceSource: 'fake',
  fakeRecording: 'reachable',
  fakeDns: false,
  globalping: { apiUrl: 'https://globalping.test/v1', token: null, defaultProbeLocation: 'Virginia+US' },
  geolite: GEOLITE_TEST_PATHS,
  ipmap: { enabled: false },
  limits: { runningPerIp: 1, perIpPerMinute: 3, perIpPerHour: 20, perHour: 200, streamsPerIp: 3 },
  bodyLimitBytes: 4096,
  traceStoreCapacity: 500,
};

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /api/v1/health', () => {
  it('returns only the status and the git SHA, nothing else', async () => {
    app = await composeApp(config);
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(Object.keys(res.json<object>()).sort()).toEqual(['status', 'version']);
    expect(res.json()).toEqual({ status: 'ok', version: '0123abcd' });
    expect(HealthResponse.safeParse(res.json()).success).toBe(true);
  });
});

describe('CORS', () => {
  it('allows the configured web origin, without credentials', async () => {
    app = await composeApp(config);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: WEB_ORIGIN },
    });

    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers a preflight from the web origin with GET, POST and DELETE only', async () => {
    app = await composeApp(config);
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/health',
      headers: { origin: WEB_ORIGIN, 'access-control-request-method': 'POST' },
    });

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    const methods = String(res.headers['access-control-allow-methods']).split(/,\s*/).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'POST']);
  });

  it('lets the web origin read Retry-After, so a refusal can show its countdown', async () => {
    app = await composeApp(config);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: WEB_ORIGIN },
    });

    expect(String(res.headers['access-control-expose-headers']).toLowerCase()).toContain(
      'retry-after',
    );
  });

  it('does not allow any other origin', async () => {
    app = await composeApp(config);
    for (const origin of ['https://evil.example', 'https://voyager-web.onrender.com.evil.example']) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin },
      });
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
  });
});

describe('security headers', () => {
  it('sets the Helmet defaults on every response', async () => {
    app = await composeApp(config);
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('errors as problem+json', () => {
  it('answers an unknown route with a 404 problem', async () => {
    app = await composeApp(config);
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });

    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toMatchObject({
      type: 'https://voyager/errors/not-found',
      title: 'Not found',
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('answers the removed Viewer Location route with a 404 problem (#86)', async () => {
    app = await composeApp(config);
    const res = await app.inject({ method: 'GET', url: '/api/v1/viewer-location' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('hides the details of an unexpected error behind INTERNAL and a request ID', async () => {
    app = await composeApp(config);
    app.get('/api/v1/boom', async () => {
      throw new Error('database password is hunter2');
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/boom' });

    expect(res.statusCode).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    const { requestId, ...rest } = res.json<Record<string, unknown>>();
    expect(rest).toEqual({
      type: 'https://voyager/errors/internal',
      title: 'Internal error',
      status: 500,
      code: 'INTERNAL',
    });
    expect(typeof requestId).toBe('string');
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toMatch(/at .*\.ts/);
  });

  it('reports a client error from the framework as a BAD_REQUEST problem', async () => {
    app = await composeApp(config);
    app.post('/api/v1/echo', async (req) => req.body);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
    expect(res.body).not.toContain('stack');
    expect(res.body).not.toMatch(/JSON at position|Unexpected token|FST_/);
  });

  it('reports a body over the size limit as a 413 PAYLOAD_TOO_LARGE problem', async () => {
    app = await composeApp(config);
    app.post('/api/v1/echo', { bodyLimit: 10 }, async (req) => req.body);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/echo',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(100) }),
    });

    expect(res.statusCode).toBe(413);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toMatchObject({
      type: 'https://voyager/errors/payload-too-large',
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });
    expect(res.body).not.toMatch(/FST_/);
  });

  it('reports an unsupported content type as a 415 UNSUPPORTED_MEDIA_TYPE problem', async () => {
    app = await composeApp(config);
    app.post('/api/v1/echo', async (req) => req.body);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/echo',
      headers: { 'content-type': 'application/x-secret-format' },
      payload: '<x/>',
    });

    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({
      type: 'https://voyager/errors/unsupported-media-type',
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
    expect(res.body).not.toContain('x-secret-format');
  });

  it('reports a framework 404 error as a NOT_FOUND problem', async () => {
    app = await composeApp(config);
    app.get('/api/v1/gone', async () => {
      throw Object.assign(new Error('row 42 missing in table secrets'), { statusCode: 404 });
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/gone' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(res.body).not.toContain('secrets');
  });

  it('keeps the status of any other client error and reports it as CLIENT_ERROR', async () => {
    app = await composeApp(config);
    app.get('/api/v1/teapot', async () => {
      throw Object.assign(new Error('internal teapot state'), { statusCode: 418 });
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/teapot' });

    expect(res.statusCode).toBe(418);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toMatchObject({
      type: 'https://voyager/errors/client-error',
      title: 'Client error',
      status: 418,
      code: 'CLIENT_ERROR',
    });
    expect(res.body).not.toContain('teapot state');
  });

  it('keeps CORS and security headers on error responses', async () => {
    app = await composeApp(config);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/nope',
      headers: { origin: WEB_ORIGIN },
    });

    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('client IP behind proxies', () => {
  it('counts TRUST_PROXY_HOPS from the right of X-Forwarded-For, ignoring spoofed entries', async () => {
    app = await composeApp(config);
    app.get('/api/v1/whoami', async (req) => ({ ip: req.ip }));
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/whoami',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 172.70.1.1, 10.0.0.5' },
    });

    expect(res.json()).toEqual({ ip: '203.0.113.7' });
  });

  it('trusts no forwarded header when TRUST_PROXY_HOPS is 0', async () => {
    app = await composeApp({ ...config, trustProxyHops: 0 });
    app.get('/api/v1/whoami', async (req) => ({ ip: req.ip }));
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/whoami',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6' },
    });

    expect(res.json()).toEqual({ ip: '127.0.0.1' });
  });
});

describe('request logging', () => {
  it('logs pino JSON with the request ID but never the Viewer IP', async () => {
    const lines: string[] = [];
    app = await composeApp(
      { ...config, logLevel: 'info' },
      { logStream: { write: (line: string) => void lines.push(line) } },
    );
    await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.7, 172.70.1.1, 10.0.0.5' },
    });

    expect(lines.length).toBeGreaterThan(0);
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries.every((entry) => typeof entry['reqId'] === 'string')).toBe(true);
    expect(lines.join('\n')).not.toContain('203.0.113.7');
  });
});
