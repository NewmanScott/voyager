import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { HealthResponse } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import { buildApp } from './app.js';

const WEB_ORIGIN = 'https://voyager-web.onrender.com';

const config: Config = {
  nodeEnv: 'test',
  port: 0,
  corsAllowedOrigins: [WEB_ORIGIN],
  trustProxyHops: 3,
  logLevel: 'silent',
  version: '0123abcd',
};

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /api/v1/health', () => {
  it('returns only the status and the git SHA', async () => {
    app = await buildApp(config);
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.json()).toEqual({ status: 'ok', version: '0123abcd' });
    expect(HealthResponse.safeParse(res.json()).success).toBe(true);
  });
});

describe('CORS', () => {
  it('allows the configured web origin, without credentials', async () => {
    app = await buildApp(config);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: WEB_ORIGIN },
    });

    expect(res.headers['access-control-allow-origin']).toBe(WEB_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers a preflight from the web origin with GET, POST and DELETE only', async () => {
    app = await buildApp(config);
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

  it('does not allow any other origin', async () => {
    app = await buildApp(config);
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
    app = await buildApp(config);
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
    app = await buildApp(config);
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

  it('hides the details of an unexpected error behind INTERNAL and a request ID', async () => {
    app = await buildApp(config);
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
    app = await buildApp(config);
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
  });

  it('keeps CORS and security headers on error responses', async () => {
    app = await buildApp(config);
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
    app = await buildApp(config);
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
    app = await buildApp({ ...config, trustProxyHops: 0 });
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
    app = await buildApp(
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
