import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ViewerLocation } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import { composeApp } from '../compose.js';
import { GEOLITE_TEST_PATHS } from '../enrichment/fake-geolite.js';

const config: Config = {
  nodeEnv: 'test',
  port: 0,
  corsAllowedOrigins: ['https://voyager-web.onrender.com'],
  trustProxyHops: 3,
  logLevel: 'silent',
  version: 'test',
  traceTimeoutMs: 60_000,
  httpCheckTimeoutMs: 10_000,
  traceTtlMs: 600_000,
  apiHostname: 'voyager-api.example.net',
  traceSource: 'fake',
  fakeRecording: 'reachable',
  globalping: { apiUrl: 'https://globalping.test/v1', token: null, defaultProbeLocation: 'Virginia+US' },
  // MaxMind's test databases: made-up locations, listed in apps/api/test-data/geolite2/README.md.
  geolite: GEOLITE_TEST_PATHS,
  ipmap: { enabled: false },
};

const NOTHING = { source: 'ip', city: null, country: null, point: null, accuracyRadiusKm: null };

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** `GET /viewer-location` from a client at `clientIp`, behind Render's three proxies (spike 0001). */
async function viewerLocationOf(clientIp: string, overrides: Partial<Config> = {}, headers: Record<string, string> = {}) {
  app ??= await composeApp({ ...config, ...overrides });
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/viewer-location',
    remoteAddress: '127.0.0.1',
    headers: { 'x-forwarded-for': `${clientIp}, 104.16.0.1, 10.0.0.5`, ...headers },
  });
  return { res, body: ViewerLocation.parse(res.json()) };
}

describe('GET /api/v1/viewer-location (FR-25)', () => {
  it("answers the city of the Viewer's IP, its point rounded to 0.1° on the server", async () => {
    // London in the test database, at 51.5142, -0.0931.
    const { res, body } = await viewerLocationOf('81.2.69.142');

    expect(res.statusCode).toBe(200);
    expect(body).toEqual({ source: 'ip', city: 'London', country: 'GB', point: { lat: 51.5, lng: -0.1 }, accuracyRadiusKm: 10 });
  });

  it('answers only the country, with no point, when GeoLite2 knows only the country', async () => {
    const { body } = await viewerLocationOf('67.43.156.1');

    expect(body).toEqual({ source: 'ip', city: null, country: 'BT', point: null, accuracyRadiusKm: null });
  });

  it('answers 200 with every field null when nothing is known', async () => {
    const { res, body } = await viewerLocationOf('1.1.1.1');

    expect(res.statusCode).toBe(200);
    expect(body).toEqual(NOTHING);
  });

  it('answers every field null without the databases, in development', async () => {
    const missing = { cityPath: '/no/such/GeoLite2-City.mmdb', asnPath: '/no/such/GeoLite2-ASN.mmdb' };
    const { res, body } = await viewerLocationOf('81.2.69.142', { geolite: missing });

    expect(res.statusCode).toBe(200);
    expect(body).toEqual(NOTHING);
  });

  it('reads the IP only by counting TRUST_PROXY_HOPS, never from client-sent headers', async () => {
    // The client claims London in headers Voyager never reads; its real address is unknown to GeoLite2.
    const { body } = await viewerLocationOf('1.1.1.1', {}, {
      'cf-connecting-ip': '81.2.69.142',
      'true-client-ip': '81.2.69.142',
      'x-real-ip': '81.2.69.142',
    });

    expect(body).toEqual(NOTHING);
  });

  it('never logs the Viewer IP (security.md §9)', async () => {
    const lines: string[] = [];
    app = await composeApp({ ...config, logLevel: 'trace' }, { logStream: { write: (line: string) => void lines.push(line) } });
    await viewerLocationOf('81.2.69.142');

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('81.2.69.142');
  });
});
