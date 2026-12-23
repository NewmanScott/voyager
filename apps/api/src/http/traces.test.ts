import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { CreateTraceResponse, Trace, TraceEvent, type RawHop, type TraceRecording } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import {
  fakeDnsClient,
  gatedDnsClient,
  hangingDnsClient,
  type FakeZoneEntry,
} from '../dns/fake-dns-client.js';
import { composeApp, type ComposeOptions } from '../compose.js';
import { createIpmap, type Ipmap, type IpmapAnswer } from '../enrichment/enrichment.js';
import { FAKE_IPMAP_API_URL, loadIpmapRecording, recordedIpmapFetch } from '../enrichment/fake-ipmap.js';
import { GEOLITE_TEST_PATHS } from '../enrichment/fake-geolite.js';
import { FakeTraceSource, loadRecording, type FakeTraceSourceOptions } from '../trace-sources/fake-trace-source.js';
import {
  FAKE_GLOBALPING_API_URL,
  fakeGlobalpingFetch,
  inProgressPoll,
  loadGlobalpingExchanges,
  type GlobalpingExchange,
} from '../trace-sources/fake-globalping-fetch.js';
import { GlobalpingTraceSource } from '../trace-sources/globalping-trace-source.js';
import type { OriginChoice, TraceSource, TraceSourceRequest } from '../trace-sources/trace-source.js';

const config: Config = {
  nodeEnv: 'test',
  port: 0,
  corsAllowedOrigins: ['https://voyager-web.onrender.com'],
  trustProxyHops: 3,
  logLevel: 'silent',
  version: 'test',
  traceTimeoutMs: 60_000,
  httpCheckTimeoutMs: 10_000,
  delegationPathTimeoutMs: 20_000,
  traceTtlMs: 600_000,
  apiHostname: 'voyager-api.example.net',
  traceSource: 'fake',
  fakeRecording: 'reachable',
  fakeDns: false,
  globalping: { apiUrl: 'https://globalping.test/v1', token: null, defaultProbeLocation: 'Virginia+US' },
  // MaxMind's test databases: made-up locations, listed in apps/api/test-data/geolite2/README.md.
  geolite: GEOLITE_TEST_PATHS,
  // Off unless a test turns it on, so placements come from the GeoLite2 test databases alone.
  ipmap: { enabled: false },
  // Generous, so tests that start several Traces from one IP never meet them; #22's tests set their own.
  limits: { runningPerIp: 100, perIpPerMinute: 1000, perIpPerHour: 1000, perHour: 1000, streamsPerIp: 100 },
  bodyLimitBytes: 4096,
  traceStoreCapacity: 500,
};

/** The abuse limits as security.md §7 sets them. */
const SPEC_LIMITS: Config['limits'] = { runningPerIp: 1, perIpPerMinute: 3, perIpPerHour: 20, perHour: 200, streamsPerIp: 3 };

const REACHABLE = await loadRecording('reachable');
const NOT_REACHED = await loadRecording('not-reached');
/** The live Trace of #54: Globalping says Los Angeles; the Hops say Buffalo, then Chicago at about 11 ms. */
const ORIGIN_DOUBTFUL = await loadRecording('origin-doubtful');

/** The fake Trace Source, playing `reachable` back with no delay between Hops unless told otherwise. */
function fakeSource(options: Partial<FakeTraceSourceOptions> = {}) {
  return new FakeTraceSource({ recording: REACHABLE, hopDelayMs: 0, ...options });
}

const ZONE: Record<string, FakeZoneEntry> = {
  'example.com': {
    A: [{ address: '93.184.215.14', ttl: 300 }],
    AAAA: [{ address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', ttl: 300 }],
  },
  'www.example.org': { CNAME: ['example.org'] },
  'example.org': { A: [{ address: '93.184.215.20', ttl: 60 }, { address: '93.184.215.21', ttl: 60 }] },
  'mixed.example': { A: [{ address: '10.0.0.1', ttl: 60 }, { address: '93.184.215.30', ttl: 60 }] },
  'internal.example': { A: [{ address: '10.0.0.1', ttl: 60 }, { address: '192.168.1.1', ttl: 60 }] },
  'v6only.example': { AAAA: [{ address: '2001:db8::1', ttl: 60 }] },
  'servfail.example': { error: 'ESERVFAIL' },
  'one.one.one.one': { A: [{ address: '1.1.1.1', ttl: 300 }] },
};

/** A clock the test moves by hand. */
function manualClock(start = Date.parse('2026-12-13T10:00:00.000Z')) {
  let nowMs = start;
  return {
    now: () => new Date(nowMs),
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function start(options: ComposeOptions = {}, overrides: Partial<Config> = {}) {
  app = await composeApp(
    { ...config, ...overrides },
    { dnsClient: () => fakeDnsClient(ZONE), traceSource: fakeSource(), ...options },
  );
  return app;
}

async function postTrace(api: FastifyInstance, url: string, remoteAddress?: string) {
  const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url }, ...(remoteAddress ? { remoteAddress } : {}) });
  return { res, body: CreateTraceResponse.parse(res.json()) };
}

/** A POST that may be refused: the response only. */
async function tryPostTrace(api: FastifyInstance, url: string, remoteAddress?: string) {
  return api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url }, ...(remoteAddress ? { remoteAddress } : {}) });
}

async function deleteTrace(api: FastifyInstance, id: string) {
  return api.inject({ method: 'DELETE', url: `/api/v1/traces/${id}` });
}

type SseMessage = { id: number; event: TraceEvent };

/** Parses an SSE body into its messages, checking each against the contracts. */
function parseSse(body: string): { messages: SseMessage[]; comments: string[] } {
  const messages: SseMessage[] = [];
  const comments: string[] = [];
  for (const block of body.split('\n\n').filter((b) => b.length > 0)) {
    const fields = new Map<string, string>();
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) {
        comments.push(line.slice(1).trim());
        continue;
      }
      const at = line.indexOf(': ');
      fields.set(line.slice(0, at), line.slice(at + 2));
    }
    if (!fields.has('event')) continue;
    messages.push({
      id: Number(fields.get('id')),
      event: TraceEvent.parse({ event: fields.get('event'), data: JSON.parse(fields.get('data') ?? '') as unknown }),
    });
  }
  return { messages, comments };
}

/** Reads the whole event stream; it ends once the Trace has finished. */
async function readEvents(api: FastifyInstance, eventsPath: string, headers: Record<string, string> = {}) {
  const res = await api.inject({ method: 'GET', url: eventsPath, headers });
  return { res, ...parseSse(res.body) };
}

async function getTrace(api: FastifyInstance, id: string) {
  return api.inject({ method: 'GET', url: `/api/v1/traces/${id}` });
}

describe('FAKE_DNS (#92)', () => {
  it("resolves example.com from the recorded zone, to the recording's Destination, with no real DNS lookup", async () => {
    app = await composeApp({ ...config, fakeDns: true }, { traceSource: fakeSource() });
    const { body } = await postTrace(app, 'http://example.com/');
    await readEvents(app, body.links.events);

    const snapshot = Trace.parse((await getTrace(app, body.traceId)).json());
    expect(snapshot.dns?.destinationIp).toBe(REACHABLE.destinationIp);
    expect(snapshot.delegationPath).toMatchObject(REACHABLE.delegationPath ?? {});
  });
});

describe('POST /api/v1/traces', () => {
  it('accepts a Target with 202, a random trace ID, links and a Location header', async () => {
    const api = await start();
    const { res, body } = await postTrace(api, 'https://example.com/path');

    expect(res.statusCode).toBe(202);
    expect(body.traceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(body).toEqual({
      traceId: body.traceId,
      phase: 'resolving',
      links: {
        self: `/api/v1/traces/${body.traceId}`,
        events: `/api/v1/traces/${body.traceId}/events`,
      },
    });
    expect(res.headers.location).toBe(`/api/v1/traces/${body.traceId}`);

    const other = await postTrace(api, 'https://example.com/path');
    expect(other.body.traceId).not.toBe(body.traceId);
  });

  it('rejects a URL that cannot be parsed with a 400 INVALID_URL problem', async () => {
    const api = await start();
    const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url: 'https://exa mple.com' } });

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toMatchObject({ code: 'INVALID_URL', status: 400 });
  });

  it.each([
    ['ftp://example.com', 'UNSUPPORTED_SCHEME', 'Only http:// and https:// URLs can be traced.'],
    ['https://example.com:8443', 'PORT_NOT_ALLOWED', 'Only the default port for http or https can be traced.'],
    ['http://user:pw@example.com', 'CREDENTIALS_NOT_ALLOWED', 'Remove the user name and password from the URL.'],
    ['http://intranet', 'INVALID_URL', 'intranet is a local name. Enter a full public hostname such as example.com.'],
    ['http://[::1]', 'INVALID_URL', 'IPv6 addresses cannot be traced. Enter a hostname or an IPv4 address.'],
  ])('rejects %s with a 400 %s problem that says why', async (url, code, detail) => {
    const api = await start();
    const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url } });

    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.json()).toEqual({
      type: `https://voyager/errors/${code.toLowerCase().replaceAll('_', '-')}`,
      title: expect.any(String) as unknown,
      status: 400,
      code,
      detail,
    });
  });

  it("rejects the API's own hostname, taken from config", async () => {
    const api = await start({}, { apiHostname: 'api.voyager.example' });
    const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url: 'https://api.voyager.example/api/v1/health' } });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'INVALID_URL' });
  });

  it('rejects a blocked IP literal with 422 BLOCKED_DESTINATION before any DNS lookup', async () => {
    let lookups = 0;
    const api = await start({
      dnsClient: () => {
        lookups += 1;
        return fakeDnsClient(ZONE);
      },
    });
    const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url: 'http://169.254.169.254/latest' } });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'BLOCKED_DESTINATION',
      status: 422,
      title: 'Blocked destination',
      detail: '169.254.169.254 is a private or reserved address, which Voyager does not trace.',
    });
    expect(lookups).toBe(0);
  });

  it('rejects a body without a url with a 400 BAD_REQUEST problem', async () => {
    const api = await start();
    const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { target: 'x' } });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('a Trace that resolves', () => {
  it('streams resolving → dns → tracing, then ends ready with the DNS result', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/path#frag');
    const { res, messages } = await readEvents(api, body.links.events);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toBe('no-cache, no-transform');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(messages.map((m) => m.id)).toEqual(messages.map((_m, i) => i + 1));
    expect(messages.map((m) => m.event.event).slice(0, 3)).toEqual(['phase', 'dns', 'phase']);
    expect(messages.at(-1)?.event.event).toBe('completed');
    expect(messages[0]?.event.data).toMatchObject({ phase: 'resolving' });
    expect(messages[1]?.event.data).toMatchObject({
      resolver: 'Voyager API (us-east)',
      destinationIp: '93.184.215.14',
      records: [
        { type: 'A', value: '93.184.215.14', ttl: 300 },
        { type: 'AAAA', value: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', ttl: 300 },
      ],
    });
    expect(messages[2]?.event.data).toMatchObject({ phase: 'tracing' });
    expect(messages.at(-2)?.event.data).toMatchObject({ phase: 'ready' });

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(messages.at(-1)?.event.data).toEqual(snapshot);
    expect(snapshot).toMatchObject({
      id: body.traceId,
      phase: 'ready',
      target: { url: 'https://example.com/path', hostname: 'example.com', scheme: 'https' },
      destination: { ip: '93.184.215.14' },
      failure: null,
    });
    // The recording's Hops are not in the GeoLite2 test databases, so none can be placed.
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    expect(snapshot).toMatchObject({
    });
    expect(snapshot.finishedAt).not.toBeNull();
  });

  it('traces a public IP literal as its own Destination, without a DNS lookup', async () => {
    let lookups = 0;
    const api = await start({
      dnsClient: () => {
        lookups += 1;
        return fakeDnsClient(ZONE);
      },
    });
    const { res: created, body } = await postTrace(api, 'http://1.1.1.1/');
    const { messages } = await readEvents(api, body.links.events);

    expect(created.statusCode).toBe(202);
    expect(messages.map((m) => m.event.event).slice(0, 2)).toEqual(['phase', 'phase']);
    expect(messages[1]?.event.data).toMatchObject({ phase: 'tracing' });
    expect(messages.at(-1)?.event.event).toBe('completed');
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({
      phase: 'ready',
      target: { url: 'http://1.1.1.1/', hostname: '1.1.1.1', scheme: 'http' },
      dns: null,
      destination: { ip: '1.1.1.1' },
      failure: null,
    });
    expect(lookups).toBe(0);
  });

  it('adds https:// to a bare hostname', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'example.com');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.target).toEqual({ url: 'https://example.com/', hostname: 'example.com', scheme: 'https' });
  });

  it('raises MULTIPLE_DESTINATIONS when DNS returns several usable IPv4 addresses', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'http://www.example.org/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.map((m) => m.event.event).slice(0, 4)).toEqual(['phase', 'dns', 'warning', 'phase']);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.destination?.ip).toBe('93.184.215.20');
    expect(snapshot.dns?.records[0]).toEqual({ type: 'CNAME', value: 'example.org', ttl: null });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['MULTIPLE_DESTINATIONS', 'ENRICHMENT_PARTIAL']);
  });

  it('traces the first allowed A record and raises no warning when the others are blocked', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://mixed.example');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.destination?.ip).toBe('93.184.215.30');
    // Only the Enrichment Warning: the recording's Hops are not in the GeoLite2 test databases.
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
  });
});

describe('a Trace that fails', () => {
  it.each([
    ['nothing.example', 'DNS_NO_RESULT'],
    ['servfail.example', 'DNS_FAILURE'],
    ['v6only.example', 'NO_IPV4'],
    ['internal.example', 'BLOCKED_DESTINATION'],
  ])('fails %s with %s, without exposing any DNS record', async (hostname, code) => {
    const api = await start();
    const { body } = await postTrace(api, `https://${hostname}/`);
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.map((m) => m.event.event)).toEqual(['phase', 'phase', 'failed']);
    expect(messages[1]?.event.data).toMatchObject({ phase: 'failed' });
    expect(messages[2]?.event.data).toMatchObject({ code });
    expect(JSON.stringify(messages[2]?.event.data)).toContain(hostname);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'failed', dns: null, destination: null, failure: { code } });
    expect(JSON.stringify(snapshot)).not.toMatch(/10\.0\.0\.1|192\.168/);
  });

  it('fails with TRACE_TIMEOUT when the Trace runs past TRACE_TIMEOUT_MS', async () => {
    const api = await start({ dnsClient: () => hangingDnsClient() }, { traceTimeoutMs: 20 });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'TRACE_TIMEOUT' } });
  });
});

describe('an unexpected error while running a Trace', () => {
  /** Captures the API's log lines as parsed JSON. */
  function logCapture() {
    const entries: Record<string, unknown>[] = [];
    return { entries, logStream: { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) } };
  }

  it('fails the Trace with INTERNAL, exposes no details, and logs the error with the trace ID', async () => {
    const { entries, logStream } = logCapture();
    const brokenClient = () => ({
      ...fakeDnsClient(ZONE),
      resolve4: () => Promise.reject(new TypeError('secret internal state is undefined')),
    });
    const api = await start({ dnsClient: brokenClient, logStream }, { logLevel: 'error' });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'INTERNAL' } });
    expect(JSON.stringify(messages)).not.toContain('secret internal state');
    const logged = entries.find((entry) => entry['traceId'] === body.traceId && entry['level'] === 50);
    expect(JSON.stringify(logged)).toContain('secret internal state');
  });

  it('logs a crash of the run itself instead of leaving an unhandled rejection', async () => {
    const { entries, logStream } = logCapture();
    let calls = 0;
    const clockThatBreaks = () => {
      calls += 1;
      // The limits check and the slot read the clock first; the Trace's creation is the third call.
      if (calls > 3) throw new Error('clock broke');
      return new Date('2026-12-13T10:00:00.000Z');
    };
    const api = await start({ now: clockThatBreaks, logStream }, { logLevel: 'error' });
    const { body } = await postTrace(api, 'https://servfail.example/');
    await new Promise((resolve) => setTimeout(resolve, 20));

    const logged = entries.find((entry) => entry['traceId'] === body.traceId && entry['msg'] === 'Trace run crashed');
    expect(JSON.stringify(logged)).toContain('clock broke');
  });
});

describe('expiry', () => {
  it('keeps a finished Trace for 10 minutes, then answers 404 TRACE_NOT_FOUND', async () => {
    const clock = manualClock();
    const api = await start({ now: clock.now });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.expiresAt).toBe('2026-12-13T10:10:00.000Z');

    clock.advance(10 * 60_000 - 1);
    expect((await getTrace(api, body.traceId)).statusCode).toBe(200);

    clock.advance(1);
    const expired = await getTrace(api, body.traceId);
    expect(expired.statusCode).toBe(404);
    expect(expired.json()).toMatchObject({ code: 'TRACE_NOT_FOUND' });
    const events = await api.inject({ method: 'GET', url: body.links.events });
    expect(events.statusCode).toBe(404);
    expect(events.json()).toMatchObject({ code: 'TRACE_NOT_FOUND' });
  });

  it('answers 404 TRACE_NOT_FOUND for an ID that never existed', async () => {
    const api = await start();
    for (const url of [
      '/api/v1/traces/6f1c2c1e-8a8c-4a4b-9b1a-0d0c1b2a3f4e',
      '/api/v1/traces/not-a-uuid/events',
    ]) {
      const res = await api.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.json()).toMatchObject({ code: 'TRACE_NOT_FOUND', status: 404 });
    }
  });
});

describe('SSE catch-up', () => {
  it('replays past events to a subscriber that joins mid-Trace, then streams live ones', async () => {
    const dns = gatedDnsClient(ZONE);
    const api = await start({ dnsClient: dns.client });
    const { body } = await postTrace(api, 'https://example.com/');

    const pending = readEvents(api, body.links.events);
    expect((await getTrace(api, body.traceId)).json()).toMatchObject({ phase: 'resolving' });
    dns.release();
    const { messages } = await pending;

    expect(messages.map((m) => m.event.event).slice(0, 3)).toEqual(['phase', 'dns', 'phase']);
    expect(messages.at(-1)?.event.event).toBe('completed');
  });

  it('gives a late subscriber the full history', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    const first = await readEvents(api, body.links.events);
    const late = await readEvents(api, body.links.events);

    expect(late.messages).toEqual(first.messages);
  });

  it('resumes after Last-Event-ID without repeating earlier events', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const all = await readEvents(api, body.links.events);
    const resumed = await readEvents(api, body.links.events, { 'last-event-id': '2' });
    expect(resumed.messages).toEqual(all.messages.slice(2));
  });

  it('sends a heartbeat comment while the Trace is quiet', async () => {
    const dns = gatedDnsClient(ZONE);
    const api = await start({ dnsClient: dns.client, heartbeatMs: 5 });
    const { body } = await postTrace(api, 'https://example.com/');

    const pending = readEvents(api, body.links.events);
    await new Promise((resolve) => setTimeout(resolve, 30));
    dns.release();
    const { comments } = await pending;

    expect(comments).toContain('heartbeat');
  });

  it('closes open streams when the API shuts down', async () => {
    const api = await start({ dnsClient: () => hangingDnsClient() });
    const { body } = await postTrace(api, 'https://example.com/');

    const pending = readEvents(api, body.links.events);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await api.close();
    app = undefined;
    const { messages } = await pending;

    expect(messages.map((m) => m.event.event)).toEqual(['phase']);
  });
});

describe('discovering the Route with the fake Trace Source', () => {
  it('goes resolving → tracing → enriching → ready, streaming the Origin and each Hop as it arrives', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    // Each Hop as it is discovered, then the three Responding Hops again, enriched. Only Hop 5 is
    // placed, by its hostname; the others are not in the GeoLite2 test databases (ENRICHMENT_PARTIAL).
    // The Delegation Path comes just before the HTTP Check.
    expect(messages.map((m) => m.event.event)).toEqual([
      'phase', 'dns', 'phase', 'origin', 'hop', 'hop', 'hop', 'hop', 'hop', 'hop',
      'phase', 'hop', 'hop', 'hop', 'warning', 'delegationPath', 'httpCheck', 'phase', 'completed',
    ]);
    const phases = messages.flatMap((m) => (m.event.event === 'phase' ? [m.event.data.phase] : []));
    expect(phases).toEqual(['resolving', 'tracing', 'enriching', 'ready']);
    expect(messages[3]?.event.data).toMatchObject({ kind: 'probe', label: 'Globalping probe, Ashburn, US (AS14618)' });
    const hops = messages.slice(0, 10).flatMap((m) => (m.event.event === 'hop' ? [m.event.data] : []));
    expect(hops.map((hop) => [hop.index, hop.kind])).toEqual([
      [1, 'internal'], [2, 'internal'], [3, 'responding'], [4, 'silent'], [5, 'responding'], [6, 'responding'],
    ]);
    expect(hops[4]).toEqual({
      index: 5,
      kind: 'responding',
      enriched: false,
      ip: '206.126.236.37',
      hostname: 'ae1.cr2-wdc12.ip4.gtt.net',
      rtt: { minMs: 2.9, avgMs: 3.4, maxMs: 4.2, samples: 3 },
      lossPercent: 0,
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      placement: { placed: false, reason: 'pending' },
    });
    expect(hops[3]).toEqual({ index: 4, kind: 'silent', enriched: false, lossPercent: 100 });
  });

  it('records the Route, the Origin, the HTTP Check and the summary on the ready Trace', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(messages.at(-1)?.event.data).toEqual(snapshot);
    expect(snapshot).toMatchObject({
      phase: 'ready',
      source: 'fake',
      origin: { label: 'Globalping probe, Ashburn, US (AS14618)' },
      httpCheck: { outcome: 'ok', statusCode: 200 },
      warnings: [expect.objectContaining({ code: 'ENRICHMENT_PARTIAL' })],
      summary: {
        hopCount: { total: 6, responding: 3, silent: 1, internal: 2, placed: 1 },
        destinationReached: true,
        totalRttMs: 3.6,
      },
    });
    expect(snapshot.hops).toHaveLength(6);
  });

  it('plays the recording back against the Destination being traced', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.hops.at(-1)).toMatchObject({ kind: 'responding', ip: '1.1.1.1' });
    expect(snapshot.summary?.destinationReached).toBe(true);
  });

  it('redacts Hops in blocked ranges to Internal Hops before any event, keeping only their latency', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    const { res } = await readEvents(api, body.links.events);
    const snapshot = (await getTrace(api, body.traceId)).body;

    for (const text of [res.body, snapshot]) {
      expect(text).not.toContain('192.168.1.1');
      expect(text).not.toContain('100.64.12.1');
    }
    expect(Trace.parse(JSON.parse(snapshot)).hops[0]).toEqual({
      index: 1,
      kind: 'internal',
      enriched: false,
      rtt: { minMs: 0.4, avgMs: 0.5, maxMs: 0.7, samples: 3 },
    });
  });

  it('raises DESTINATION_NOT_REACHED during tracing when the Route ends before the Destination answers', async () => {
    const api = await start({ traceSource: fakeSource({ recording: NOT_REACHED }) });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    const names = messages.map((m) => m.event.event);
    const enriching = messages.findIndex((m) => m.event.event === 'phase' && m.event.data.phase === 'enriching');
    expect(names.indexOf('warning')).toBeGreaterThan(names.slice(0, enriching).lastIndexOf('hop'));
    expect(names.indexOf('warning')).toBeLessThan(enriching);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.phase).toBe('ready');
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['DESTINATION_NOT_REACHED', 'ENRICHMENT_PARTIAL']);
    expect(snapshot.summary).toEqual({
      hopCount: { total: 6, responding: 3, silent: 2, internal: 1, placed: 0 },
      destinationReached: false,
      totalRttMs: 88.9,
    });
  });
});

describe('a Trace that runs out of time while tracing', () => {
  it('fails with TRACE_TIMEOUT when no Hop arrived before TRACE_TIMEOUT_MS', async () => {
    const api = await start({ traceSource: fakeSource({ stallAfterHops: 0 }) }, { traceTimeoutMs: 30 });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'TRACE_TIMEOUT' } });
    expect(Trace.parse((await getTrace(api, body.traceId)).json()).hops).toEqual([]);
  });

  it('is ready with the Hops so far, TRACE_TRUNCATED and DESTINATION_NOT_REACHED when Hops had arrived', async () => {
    // Long enough for three Hops even on a busy machine; the stall then outlasts it.
    const api = await start({ traceSource: fakeSource({ stallAfterHops: 3 }) }, { traceTimeoutMs: 300 });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event.event).toBe('completed');
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.phase).toBe('ready');
    expect(snapshot.hops.map((hop) => hop.index)).toEqual([1, 2, 3]);
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['TRACE_TRUNCATED', 'DESTINATION_NOT_REACHED', 'ENRICHMENT_PARTIAL']);
    expect(snapshot.summary).toMatchObject({ destinationReached: false, totalRttMs: 2.1 });
  });

  it('keeps an HTTP Check that finished before the timeout on the truncated Trace', async () => {
    const api = await start({ traceSource: fakeSource({ stallAfterHops: 3 }) }, { traceTimeoutMs: 300 });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.map(({ event }) => event)).toContainEqual({ event: 'httpCheck', data: REACHABLE.httpCheck });
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.warnings.map((w) => w.code)).toContain('TRACE_TRUNCATED');
    expect(snapshot.httpCheck).toEqual(REACHABLE.httpCheck);
  });
});

describe('choosing the Trace Source from configuration (ADR-0002)', () => {
  it('plays back the reachable recording when TRACE_SOURCE is fake', async () => {
    const api = await start({ traceSource: undefined }, { traceSource: 'fake' });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', source: 'fake', summary: { hopCount: { total: 6 } } });
  });

  it('plays back the recording FAKE_RECORDING names', async () => {
    const api = await start({ traceSource: undefined }, { traceSource: 'fake', fakeRecording: 'origin-doubtful' });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.origin?.label).toBe('Globalping probe, Los Angeles, US (AS36352)');
  });

  it('measures with Globalping when TRACE_SOURCE is globalping, and fails with TRACE_SOURCE_UNAVAILABLE rather than falling back', async () => {
    const unreachable = fakeGlobalpingFetch([]);
    const api = await start(
      { traceSource: undefined, globalpingFetch: unreachable.fetch },
      { traceSource: 'globalping', globalping: { apiUrl: FAKE_GLOBALPING_API_URL, token: null, defaultProbeLocation: 'Virginia+US' } },
    );
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(unreachable.requests[0]).toMatchObject({ method: 'POST', path: '/measurements', body: { target: '93.184.215.14' } });
    expect(messages.some((m) => m.event.event === 'hop')).toBe(false);
    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'TRACE_SOURCE_UNAVAILABLE' } });
    expect(Trace.parse((await getTrace(api, body.traceId)).json()).source).toBe('globalping');
  });
});

/** Wraps a Trace Source and keeps each request it is started with. */
function spyingSource(inner: TraceSource) {
  const requests: TraceSourceRequest[] = [];
  const source: TraceSource = {
    kind: inner.kind,
    start: (request) => {
      requests.push(request);
      return inner.start(request);
    },
  };
  return { source, requests };
}

describe("the Viewer's country, for choosing the Probe", () => {
  // Render's chain (spike 0001): client, Cloudflare edge, Render internal; the socket peer is the sidecar.
  const forwarded = { 'x-forwarded-for': '6.6.6.6, 203.0.113.7, 104.16.0.1, 10.0.0.5' };

  it('is looked up from the client IP found by counting TRUST_PROXY_HOPS, then passed to the Trace Source', async () => {
    const looked: string[] = [];
    const spy = spyingSource(fakeSource());
    const api = await start({
      traceSource: spy.source,
      viewerCountry: (ip) => {
        looked.push(ip);
        return 'GB';
      },
    });
    const res = await api.inject({
      method: 'POST',
      url: '/api/v1/traces',
      payload: { url: 'https://example.com/' },
      headers: forwarded,
      remoteAddress: '127.0.0.1',
    });
    await readEvents(api, CreateTraceResponse.parse(res.json()).links.events);

    expect(looked).toEqual(['203.0.113.7']);
    expect(spy.requests.map((request) => request.viewerCountry)).toEqual(['GB']);
  });

  it('is never written to the logs (#86)', async () => {
    const entries: Record<string, unknown>[] = [];
    const logStream = { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) };
    const api = await start({ traceSource: spyingSource(fakeSource()).source, viewerCountry: () => 'GB', logStream }, { logLevel: 'info' });
    const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url: 'https://example.com/' }, headers: forwarded, remoteAddress: '127.0.0.1' });
    await readEvents(api, CreateTraceResponse.parse(res.json()).links.events);

    const started = entries.find((entry) => entry['msg'] === 'Trace started');
    expect(started).toBeDefined();
    expect(Object.values(started ?? {})).not.toContain('GB');
    expect(entries.filter((entry) => 'viewerCountry' in entry)).toEqual([]);
  });

  it.each([
    ['a Probe in the Viewer\'s country', REACHABLE],
    ['a Probe whose stated location is doubtful', ORIGIN_DOUBTFUL],
  ])('is not given away by logging where the Origin is, for %s (#86)', async (_, recording) => {
    const entries: Record<string, unknown>[] = [];
    const logStream = { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) };
    const api = await start({ traceSource: fakeSource({ recording }), logStream }, { logLevel: 'info' });
    const { body } = await postTrace(api, `http://${recording.destinationIp}/`);
    await readEvents(api, body.links.events);

    const { origin } = Trace.parse((await getTrace(api, body.traceId)).json());
    const places = [origin?.label, origin?.location.city].filter((place): place is string => typeof place === 'string');
    expect(places.length).toBeGreaterThan(0);
    const logged = JSON.stringify(entries);
    for (const place of places) expect(logged).not.toContain(place);
    expect(entries.filter((entry) => 'referenceCity' in entry)).toEqual([]);
  });

  it('is null when the lookup knows nothing about the IP', async () => {
    const spy = spyingSource(fakeSource());
    const api = await start({ traceSource: spy.source, viewerCountry: () => null });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    expect(spy.requests.map((request) => request.viewerCountry)).toEqual([null]);
  });

  it.each(['Germany', 'gb', 'G1', ''])('is null when the lookup answers %j, which is not an ISO 3166-1 alpha-2 code', async (answer) => {
    const spy = spyingSource(fakeSource());
    const api = await start({ traceSource: spy.source, viewerCountry: () => answer });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    expect(spy.requests.map((request) => request.viewerCountry)).toEqual([null]);
  });

  it('ignores a country header sent by the client', async () => {
    const spy = spyingSource(fakeSource());
    const api = await start({ traceSource: spy.source });
    const res = await api.inject({
      method: 'POST',
      url: '/api/v1/traces',
      payload: { url: 'https://example.com/' },
      headers: { 'cf-ipcountry': 'FR', 'x-country-code': 'FR' },
    });
    await readEvents(api, CreateTraceResponse.parse(res.json()).links.events);

    expect(spy.requests.map((request) => request.viewerCountry)).toEqual([null]);
  });
});

/** The Globalping Trace Source replaying `exchanges`, with no pause between polls unless `wait` says otherwise. */
function recordedGlobalping(exchanges: readonly GlobalpingExchange[], wait: (ms: number, signal: AbortSignal) => Promise<void> = async () => {}) {
  return new GlobalpingTraceSource({
    apiUrl: FAKE_GLOBALPING_API_URL,
    token: null,
    defaultProbeLocation: 'Virginia+US',
    fetch: fakeGlobalpingFetch(exchanges).fetch,
    wait,
  });
}

const CreatedId = z.object({ id: z.string() });

/**
 * The recorded `http-check` run, but with Globalping refusing the Host override first, so the HTTP
 * Check falls back to letting the Probe resolve the hostname. `httpPolls` replace the recorded
 * polls of the fallback `http` measurement, given those polls.
 */
async function hostOverrideRefused(
  httpPolls?: (recorded: GlobalpingExchange[]) => GlobalpingExchange[],
): Promise<GlobalpingExchange[]> {
  const recorded = await loadGlobalpingExchanges('http-check');
  const rejected = await loadGlobalpingExchanges('host-override-rejected');
  const refused = rejected.exchanges.find((exchange) => exchange.response.status === 400);
  const httpPost = recorded.exchanges.find(
    (exchange) => exchange.request.method === 'POST' && z.object({ type: z.literal('http') }).safeParse(exchange.request.body).success,
  );
  if (!refused || !httpPost) throw new Error('short recording');
  const id = CreatedId.parse(httpPost.response.body).id;
  const isHttpPoll = (exchange: GlobalpingExchange) => exchange.request.path === `/measurements/${id}`;
  const exchanges = recorded.exchanges.flatMap((exchange) => {
    if (exchange === httpPost) return [refused, httpPost];
    if (httpPolls && isHttpPoll(exchange)) return [];
    return [exchange];
  });
  return httpPolls ? [...exchanges, ...httpPolls(recorded.exchanges.filter(isHttpPoll))] : exchanges;
}

describe('a Route and HTTP Check measured by Globalping (recorded)', () => {
  it('is ready with the Probe as the Origin, PROBE_LOCATION_FALLBACK, every Hop and the HTTP Check from the same Probe', async () => {
    const recorded = await loadGlobalpingExchanges('http-check');
    const api = await start({ traceSource: recordedGlobalping(recorded.exchanges) });
    const { body } = await postTrace(api, 'https://one.one.one.one/help/?lang=en');
    const { messages } = await readEvents(api, body.links.events);

    const names = messages.map((m) => m.event.event);
    expect(names.indexOf('warning')).toBe(names.indexOf('origin') + 1);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({
      phase: 'ready',
      source: 'globalping',
      origin: { kind: 'probe', label: 'Globalping probe, Ashburn, US (AS31898)' },
      httpCheck: {
        outcome: 'ok',
        statusCode: 200,
        redirectLocation: null,
        timings: { totalMs: 92, dnsMs: null, tcpMs: 1, tlsMs: 7, firstByteMs: 84, downloadMs: 0 },
        protocol: 'HTTP/1.1',
      },
      summary: { hopCount: { total: 6 }, destinationReached: true },
    });
    expect(messages.map(({ event }) => event)).toContainEqual({ event: 'httpCheck', data: snapshot.httpCheck });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'ENRICHMENT_PARTIAL']);
  });

  it('raises HOST_OVERRIDE_UNSUPPORTED when the Probe had to resolve the hostname itself', async () => {
    const api = await start({ traceSource: recordedGlobalping(await hostOverrideRefused()) });
    const { body } = await postTrace(api, 'https://one.one.one.one/help/?lang=en');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.phase).toBe('ready');
    expect(snapshot.httpCheck).toMatchObject({ outcome: 'ok', statusCode: 200 });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'ENRICHMENT_PARTIAL', 'HOST_OVERRIDE_UNSUPPORTED']);
  });

  it('keeps HOST_OVERRIDE_UNSUPPORTED when the HTTP Check then fails', async () => {
    const broken = ([poll]: GlobalpingExchange[]): GlobalpingExchange[] =>
      poll ? [{ ...poll, response: { status: 500, etag: null } }] : [];
    const api = await start({ traceSource: recordedGlobalping(await hostOverrideRefused(broken)) });
    const { body } = await postTrace(api, 'https://one.one.one.one/help/?lang=en');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', httpCheck: { outcome: 'failed' } });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'ENRICHMENT_PARTIAL', 'HOST_OVERRIDE_UNSUPPORTED', 'HTTP_CHECK_FAILED']);
  });

  it('keeps HOST_OVERRIDE_UNSUPPORTED when the HTTP Check then times out', async () => {
    // The recorded result, but the measurement never finishes.
    const stillRunning = ([poll]: GlobalpingExchange[]): GlobalpingExchange[] =>
      poll ? [{ ...poll, response: { ...poll.response, body: { ...z.looseObject({}).parse(poll.response.body), status: 'in-progress' } } }] : [];
    const exchanges = await hostOverrideRefused(stillRunning);
    const api = await start(
      { traceSource: recordedGlobalping(exchanges, (_ms, signal) => delay(1, undefined, { signal })) },
      { httpCheckTimeoutMs: 50 },
    );
    const { body } = await postTrace(api, 'https://one.one.one.one/help/?lang=en');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', httpCheck: { outcome: 'timeout' } });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'ENRICHMENT_PARTIAL', 'HOST_OVERRIDE_UNSUPPORTED', 'HTTP_CHECK_FAILED']);
  });

  it('is ready with HTTP_CHECK_FAILED when Globalping could not run the HTTP Check', async () => {
    const recorded = await loadGlobalpingExchanges('reachable');
    const api = await start({ traceSource: recordedGlobalping(recorded.exchanges) });
    const { body } = await postTrace(api, 'https://1.1.1.1/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', httpCheck: { outcome: 'failed', statusCode: null } });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'ENRICHMENT_PARTIAL', 'HTTP_CHECK_FAILED']);
  });
});

describe('an HTTP Check that fails (#20)', () => {
  const NO_TIMINGS = { totalMs: null, dnsMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null };

  it('is ready with a failed HTTP Check and HTTP_CHECK_FAILED when the check could not be run', async () => {
    const api = await start({ traceSource: fakeSource({ failHttpCheck: true }) });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event.event).toBe('completed');
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.phase).toBe('ready');
    expect(snapshot.hops).toHaveLength(6);
    expect(snapshot.httpCheck).toEqual({ outcome: 'failed', statusCode: null, redirectLocation: null, timings: NO_TIMINGS, protocol: null });
    expect(snapshot.warnings.map(({ code, message }) => ({ code, message }))).toEqual([
      { code: 'ENRICHMENT_PARTIAL', message: '2 of 3 Responding Hops could not be placed on the globe: they have no credible city-level location.' },
      { code: 'HTTP_CHECK_FAILED', message: 'The HTTP Check of example.com failed: no HTTP response came back.' },
    ]);
  });

  it('raises HTTP_CHECK_FAILED when the Probe got no response', async () => {
    const failed = { ...REACHABLE.httpCheck, outcome: 'failed' as const, statusCode: null, protocol: null };
    const api = await start({ traceSource: fakeSource({ recording: { ...REACHABLE, httpCheck: failed } }) });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    const names = messages.map((m) => m.event.event);
    expect(names.lastIndexOf('warning')).toBe(names.indexOf('httpCheck') + 1);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', httpCheck: failed });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL', 'HTTP_CHECK_FAILED']);
  });

  it('times out after HTTP_CHECK_TIMEOUT_MS with HTTP_CHECK_FAILED, and the Trace is still ready', async () => {
    const spy = spyingSource(fakeSource({ stallHttpCheck: true }));
    const api = await start({ traceSource: spy.source }, { httpCheckTimeoutMs: 30 });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event.event).toBe('completed');
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.phase).toBe('ready');
    expect(snapshot.httpCheck).toEqual({ outcome: 'timeout', statusCode: null, redirectLocation: null, timings: NO_TIMINGS, protocol: null });
    expect(snapshot.warnings.map(({ code, message }) => ({ code, message }))).toEqual([
      { code: 'ENRICHMENT_PARTIAL', message: '2 of 3 Responding Hops could not be placed on the globe: they have no credible city-level location.' },
      { code: 'HTTP_CHECK_FAILED', message: 'The HTTP Check of example.com took longer than 0.03 s.' },
    ]);
    expect(spy.requests[0]?.httpCheckSignal.aborted).toBe(true);
    expect(spy.requests[0]?.signal.aborted).toBe(false);
  });

  it("says the Trace stopped the HTTP Check, not its own timeout, when TRACE_TIMEOUT_MS passes first", async () => {
    const api = await start({ traceSource: fakeSource({ stallAfterHops: 3, stallHttpCheck: true }) }, { traceTimeoutMs: 50 });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', httpCheck: { outcome: 'timeout' } });
    expect(snapshot.warnings.find((w) => w.code === 'HTTP_CHECK_FAILED')?.message).toBe(
      'The HTTP Check of example.com was stopped with the Trace before a response came back.',
    );
  });

  it('stops the HTTP Check once the Trace has failed', async () => {
    const spy = spyingSource(fakeSource({ failAfterHops: 0, stallHttpCheck: true }));
    const api = await start({ traceSource: spy.source });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'TRACE_SOURCE_UNAVAILABLE' } });
    expect(messages.some((m) => m.event.event === 'httpCheck')).toBe(false);
    expect(spy.requests[0]?.httpCheckSignal.aborted).toBe(true);
  });
});

describe('the Delegation Path (#92)', () => {
  /** The API's log lines about the Delegation Path, parsed. */
  function delegationPathLogs() {
    const entries: Record<string, unknown>[] = [];
    const logStream = { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) };
    const about = () => entries.filter((entry) => String(entry['msg']).includes('Delegation Path'));
    return { logStream, about };
  }
  /**
   * example.com's Delegation Path as the reachable recording carries it (measured on a Globalping
   * probe), each name server unplaced: IPmap is off and the test GeoLite2 knows none of them.
   */
  const UNPLACED = { location: { city: null, country: null, point: null, accuracyRadiusKm: null }, placement: { placed: false, reason: 'no-location' } };
  const EXAMPLE_COM_PATH = {
    referrals: [
      { zone: '.', server: 'l.root-servers.net', ip: '199.7.83.42', timeMs: 0, ...UNPLACED },
      { zone: 'com.', server: 'd.gtld-servers.net', ip: '192.31.80.30', timeMs: 11, ...UNPLACED },
    ],
    answer: { zone: 'example.com.', server: 'elliott.ns.cloudflare.com', ip: '162.159.44.228', timeMs: 3, alias: null, ...UNPLACED },
  };

  it("streams the Target hostname's Delegation Path before the Trace is ready, and keeps it on the ready Trace", async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    const names = messages.map((m) => m.event.event);
    const at = names.indexOf('delegationPath');
    expect(messages[at]?.event.data).toEqual(EXAMPLE_COM_PATH);
    const ready = messages.findIndex((m) => m.event.event === 'phase' && m.event.data.phase === 'ready');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(ready);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.delegationPath).toEqual(EXAMPLE_COM_PATH);
  });

  it('has none for an IP-literal Target, which was not resolved, asks the Trace Source for none, and logs nothing about it', async () => {
    const spy = spyingSource(fakeSource());
    const logs = delegationPathLogs();
    const api = await start({ traceSource: spy.source, logStream: logs.logStream }, { logLevel: 'info' });
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.some((m) => m.event.event === 'delegationPath')).toBe(false);
    expect(spy.requests[0]?.delegationHostname).toBeNull();
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: null });
    expect(logs.about()).toEqual([]);
  });

  it('is left out quietly when it could not be measured: no Warning, the Trace is ready, and a warn log says why', async () => {
    const logs = delegationPathLogs();
    const api = await start({ traceSource: fakeSource({ failDelegationPath: true }), logStream: logs.logStream }, { logLevel: 'info' });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.some((m) => m.event.event === 'delegationPath')).toBe(false);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: null, httpCheck: { outcome: 'ok' } });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    expect(logs.about()).toEqual([
      expect.objectContaining({ level: 40, traceId: body.traceId, reason: 'unavailable', msg: 'Delegation Path could not be measured' }),
    ]);
  });

  it.each(['not-finished', 'no-zone', 'too-few-replies', 'no-answer'] as const)(
    'is left out quietly when the result is not one (%s), with an info log giving that reason',
    async (reason) => {
      const logs = delegationPathLogs();
      const api = await start({ traceSource: fakeSource({ unusableDelegationPath: reason }), logStream: logs.logStream }, { logLevel: 'info' });
      const { body } = await postTrace(api, 'https://example.com/');
      const { messages } = await readEvents(api, body.links.events);

      expect(messages.some((m) => m.event.event === 'delegationPath')).toBe(false);
      const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
      expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: null });
      expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
      expect(logs.about()).toEqual([expect.objectContaining({ level: 30, traceId: body.traceId, reason, msg: 'Delegation Path left out' })]);
    },
  );

  it("is waited for past the HTTP Check's time limit, within its own (#100): ready comes after it", async () => {
    const api = await start({ traceSource: fakeSource({ delayDelegationPathMs: 100 }) }, { httpCheckTimeoutMs: 30, delegationPathTimeoutMs: 5_000 });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    const names = messages.map((m) => m.event.event);
    const at = names.indexOf('delegationPath');
    const ready = messages.findIndex((m) => m.event.event === 'phase' && m.event.data.phase === 'ready');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(ready);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: EXAMPLE_COM_PATH });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
  });

  it('is waited for no longer than DELEGATION_PATH_TIMEOUT_MS, then left out quietly with an info log saying so', async () => {
    const spy = spyingSource(fakeSource({ stallDelegationPath: true }));
    const logs = delegationPathLogs();
    const api = await start({ traceSource: spy.source, logStream: logs.logStream }, { httpCheckTimeoutMs: 5_000, delegationPathTimeoutMs: 30, logLevel: 'info' });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event.event).toBe('completed');
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: null, httpCheck: { outcome: 'ok' } });
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    expect(spy.requests[0]?.delegationPathSignal.aborted).toBe(true);
    expect(logs.about()).toEqual([expect.objectContaining({ level: 30, traceId: body.traceId, reason: 'time-limit', msg: 'Delegation Path left out' })]);
  });

  it('is stopped with the Trace when TRACE_TIMEOUT_MS passes first, with an info log saying so', async () => {
    const logs = delegationPathLogs();
    const api = await start(
      { traceSource: fakeSource({ stallAfterHops: 3, stallDelegationPath: true }), logStream: logs.logStream },
      { traceTimeoutMs: 50, delegationPathTimeoutMs: 5_000, logLevel: 'info' },
    );
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: null });
    expect(logs.about()).toEqual([
      expect.objectContaining({ level: 30, traceId: body.traceId, phase: 'tracing', reason: 'trace-stopped', msg: 'Delegation Path left out' }),
    ]);
  });

  it('is stopped when the Viewer cancels the Trace, and logs nothing: no one will read it', async () => {
    const logs = delegationPathLogs();
    const spy = spyingSource(fakeSource({ stallAfterHops: 3, stallDelegationPath: true }));
    const api = await start({ traceSource: spy.source, logStream: logs.logStream }, { logLevel: 'info' });
    const { body } = await postTrace(api, 'https://example.com/');
    const pending = readEvents(api, body.links.events);
    await delay(20);

    expect((await deleteTrace(api, body.traceId)).statusCode).toBe(204);
    await pending;
    expect(spy.requests[0]?.delegationPathSignal.aborted).toBe(true);
    expect(logs.about()).toEqual([]);
  });

  it('logs nothing when the Trace fails before any Hop', async () => {
    const logs = delegationPathLogs();
    const api = await start({ traceSource: fakeSource({ failAfterHops: 0, stallDelegationPath: true }), logStream: logs.logStream }, { logLevel: 'info' });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    expect(logs.about()).toEqual([]);
  });

  it("is not stopped by the HTTP Check's time limit: a timed-out HTTP Check still gets its Delegation Path (#100)", async () => {
    const api = await start(
      { traceSource: fakeSource({ stallHttpCheck: true, delayDelegationPathMs: 100 }) },
      { httpCheckTimeoutMs: 30, delegationPathTimeoutMs: 5_000 },
    );
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: EXAMPLE_COM_PATH, httpCheck: { outcome: 'timeout' } });
  });

  it("does not stop the HTTP Check at its own time limit (#100)", async () => {
    const api = await start(
      { traceSource: fakeSource({ stallDelegationPath: true, delayHttpCheckMs: 100 }) },
      { httpCheckTimeoutMs: 5_000, delegationPathTimeoutMs: 30 },
    );
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', delegationPath: null, httpCheck: { outcome: 'ok' } });
  });
});

describe('a Trace Source that fails after the first Hop (#19, PRD principle 4)', () => {
  it('is ready with the Hops so far, TRACE_TRUNCATED and DESTINATION_NOT_REACHED, not failed', async () => {
    const api = await start({ traceSource: fakeSource({ failAfterHops: 3 }) });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event.event).toBe('completed');
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.phase).toBe('ready');
    expect(snapshot.failure).toBeNull();
    expect(snapshot.hops.map((hop) => hop.index)).toEqual([1, 2, 3]);
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['TRACE_TRUNCATED', 'DESTINATION_NOT_REACHED', 'ENRICHMENT_PARTIAL']);
    expect(snapshot.warnings[0]?.message).toBe('The Trace Source stopped before the Route was complete.');
  });

  it('still fails with TRACE_SOURCE_UNAVAILABLE when it fails before any Hop', async () => {
    const api = await start({ traceSource: fakeSource({ failAfterHops: 0 }) });
    const { body } = await postTrace(api, 'https://example.com/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'TRACE_SOURCE_UNAVAILABLE' } });
  });
});

const GLOBALPING_REACHABLE = await loadGlobalpingExchanges('reachable');

describe('a Globalping measurement that stops before it finishes (architecture.md §3.3)', () => {
  const [created, ...polls] = GLOBALPING_REACHABLE.exchanges;
  const finished = polls.at(-1);
  if (!created || !finished) throw new Error('short recording');
  const partial = inProgressPoll(finished, 4);

  function globalping(exchanges: GlobalpingExchange[], wait?: () => Promise<void>) {
    return new GlobalpingTraceSource({
      apiUrl: FAKE_GLOBALPING_API_URL,
      token: null,
      defaultProbeLocation: 'Virginia+US',
      fetch: fakeGlobalpingFetch(exchanges).fetch,
      ...(wait ? { wait } : {}),
    });
  }

  it('is ready with the Hops answered so far and TRACE_TRUNCATED when Globalping fails mid-poll', async () => {
    const broken: GlobalpingExchange = { request: { method: 'GET', path: '/measurements/x' }, response: { status: 429, etag: null } };
    const api = await start({ traceSource: globalping([created, partial, broken], async () => {}) });
    const { body } = await postTrace(api, 'https://1.1.1.1/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', failure: null });
    expect(snapshot.hops.map((hop) => hop.index)).toEqual([1, 2, 3, 4]);
    // The recording has no `http` measurement, so the HTTP Check fails too.
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'TRACE_TRUNCATED', 'DESTINATION_NOT_REACHED', 'ENRICHMENT_PARTIAL', 'HTTP_CHECK_FAILED']);
  });

  it('is ready with the Hops answered so far and TRACE_TRUNCATED when TRACE_TIMEOUT_MS ends it mid-poll', async () => {
    // The default wait between polls (500 ms) outlasts the timeout, so the Trace times out while waiting.
    const api = await start({ traceSource: globalping([created, partial]) }, { traceTimeoutMs: 200 });
    const { body } = await postTrace(api, 'https://1.1.1.1/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot).toMatchObject({ phase: 'ready', failure: null });
    expect(snapshot.hops.map((hop) => hop.index)).toEqual([1, 2, 3, 4]);
    // The recording has no `http` measurement, so the HTTP Check fails too.
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['PROBE_LOCATION_FALLBACK', 'TRACE_TRUNCATED', 'DESTINATION_NOT_REACHED', 'ENRICHMENT_PARTIAL', 'HTTP_CHECK_FAILED']);
    expect(snapshot.warnings[1]?.message).toMatch(/stopped after 0.2 s/);
  });

  it('fails with TRACE_TIMEOUT when TRACE_TIMEOUT_MS ends it before any TTL has answered', async () => {
    const api = await start({ traceSource: globalping([created, inProgressPoll(finished, 0)]) }, { traceTimeoutMs: 200 });
    const { body } = await postTrace(api, 'https://1.1.1.1/');
    const { messages } = await readEvents(api, body.links.events);

    expect(messages.at(-1)?.event).toMatchObject({ event: 'failed', data: { code: 'TRACE_TIMEOUT' } });
  });
});

describe('enriching the Route (#21)', () => {
  const rtt = (minMs: number) => ({ minMs, avgMs: minMs + 0.5, maxMs: minMs + 1, samples: 3 });
  /** From a Probe in London, through Hops whose locations the test databases know (or don't). */
  const FROM_LONDON: TraceRecording = {
    ...REACHABLE,
    description: 'Hops the GeoLite2 test databases place, or not, from a Probe in London.',
    destinationIp: '198.51.100.99',
    origin: {
      kind: 'probe',
      label: 'Globalping probe, London, GB (AS2856)',
      network: { asn: 2856, organisation: 'BTnet UK Regional network' },
      location: { city: 'London', country: 'GB', point: { lat: 51.5142, lng: -0.0931 }, accuracyRadiusKm: 10 },
    },
    hops: [
      { index: 1, kind: 'responding', ip: '192.168.1.1', hostname: null, rtt: rtt(0.4), lossPercent: 0 },
      { index: 2, kind: 'responding', ip: '81.2.69.142', hostname: null, rtt: rtt(1), lossPercent: 0 }, // London
      { index: 3, kind: 'silent', lossPercent: 100 },
      { index: 4, kind: 'responding', ip: '89.160.20.128', hostname: null, rtt: rtt(14), lossPercent: 0 }, // Linköping, ~1260 km
      { index: 5, kind: 'responding', ip: '67.43.156.1', hostname: null, rtt: rtt(20), lossPercent: 0 }, // BT, no city, ~7600 km to its edge
      { index: 6, kind: 'responding', ip: '216.160.83.57', hostname: null, rtt: rtt(30), lossPercent: 0 }, // Milton, US, ~7700 km
      { index: 7, kind: 'responding', ip: '198.51.100.99', hostname: null, rtt: rtt(31), lossPercent: 0 }, // the Destination
    ],
  };

  function fromLondon(overrides: Partial<TraceRecording> = {}) {
    return fakeSource({ recording: { ...FROM_LONDON, ...overrides } });
  }

  it('sends each Responding Hop again, enriched under the same index, once the Trace is enriching', async () => {
    const api = await start({ traceSource: fromLondon() });
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    const { messages } = await readEvents(api, body.links.events);

    const enrichingAt = messages.findIndex((m) => m.event.event === 'phase' && m.event.data.phase === 'enriching');
    const updates = messages.slice(enrichingAt + 1).flatMap((m) => (m.event.event === 'hop' ? [m.event.data] : []));
    expect(updates.map((hop) => [hop.index, hop.kind, hop.enriched])).toEqual([
      [2, 'responding', true], [4, 'responding', true], [5, 'responding', true], [6, 'responding', true], [7, 'responding', true],
    ]);
    expect(updates[1]).toMatchObject({
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
    });
  });

  it('never enriches Internal or Silent Hops', async () => {
    const api = await start({ traceSource: fromLondon() });
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    const { messages } = await readEvents(api, body.links.events);

    const hopEvents = messages.flatMap((m) => (m.event.event === 'hop' ? [m.event.data] : []));
    expect(hopEvents.filter((hop) => hop.index === 1)).toEqual([{ index: 1, kind: 'internal', enriched: false, rtt: rtt(0.4) }]);
    expect(hopEvents.filter((hop) => hop.index === 3)).toEqual([{ index: 3, kind: 'silent', enriched: false, lossPercent: 100 }]);
  });

  it('places each Responding Hop, or gives the reason it is not placed, and counts the placed ones', async () => {
    const api = await start({ traceSource: fromLondon() });
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.hops.map((hop) => (hop.kind === 'responding' ? [hop.index, hop.placement] : [hop.index, hop.kind]))).toEqual([
      [1, 'internal'],
      [2, { placed: true, source: 'geolite2' }],
      [3, 'silent'],
      [4, { placed: true, source: 'geolite2' }],
      [5, { placed: false, reason: 'implausible' }], // 20 ms reaches 2000 km: Bhutan's nearest edge is too far (#45)
      [6, { placed: false, reason: 'implausible' }],
      [7, { placed: false, reason: 'no-location' }],
    ]);
    expect(snapshot.summary?.hopCount).toEqual({ total: 7, responding: 5, silent: 1, internal: 1, placed: 2 });
  });

  it('raises ENRICHMENT_PARTIAL when some Responding Hops cannot be located', async () => {
    const api = await start({ traceSource: fromLondon() });
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    const { messages } = await readEvents(api, body.links.events);

    const warnings = messages.flatMap((m) => (m.event.event === 'warning' ? [m.event.data] : []));
    expect(warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    expect(warnings[0]?.message).toBe('3 of 5 Responding Hops could not be placed on the globe: they have no credible city-level location.');
  });

  it('raises no ENRICHMENT_PARTIAL when every Responding Hop is placed', async () => {
    const hops: RawHop[] = [
      { index: 1, kind: 'responding', ip: '81.2.69.142', hostname: null, rtt: rtt(1), lossPercent: 0 },
      { index: 2, kind: 'silent', lossPercent: 100 },
      { index: 3, kind: 'responding', ip: '198.51.100.99', hostname: null, rtt: rtt(14), lossPercent: 0 },
    ];
    const api = await start({ traceSource: fromLondon({ hops }) });
    const { body } = await postTrace(api, 'http://89.160.20.128/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.summary?.hopCount.placed).toBe(2);
    expect(snapshot.warnings).toEqual([]);
  });

  it('enriches the Destination', async () => {
    const api = await start({ traceSource: fromLondon() });
    const { body } = await postTrace(api, 'http://89.160.20.128/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.destination).toEqual({
      ip: '89.160.20.128',
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
      anycast: false,
    });
  });

  it('skips the latency vs location check when the Origin has no point', async () => {
    const origin = { ...FROM_LONDON.origin, location: { city: null, country: null, point: null, accuracyRadiusKm: null } };
    const api = await start({ traceSource: fromLondon({ origin }) });
    const { body } = await postTrace(api, 'http://1.1.1.1/');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.hops[5]).toMatchObject({ index: 6, location: { city: 'Milton' }, placement: { placed: true, source: 'geolite2' } });
  });

  describe('placing Hops with RIPE IPmap first (#41)', () => {
    const PARIS = { city: 'Paris', country: 'FR', point: { lat: 48.8566, lng: 2.3522 }, accuracyRadiusKm: 12 };

    /** An IPmap that gives `answers`, or is unavailable, and records what it was asked. */
    function fakeIpmap(answers: Record<string, IpmapAnswer> | 'unavailable') {
      const asked: string[][] = [];
      const ipmap: Ipmap = {
        locate: (ips) => {
          asked.push([...ips]);
          return Promise.resolve(
            answers === 'unavailable'
              ? { ok: false, error: new Error('IPmap is down'), attempts: 2 }
              : { ok: true, answers: new Map(ips.map((ip) => [ip, answers[ip] ?? { kind: 'none' }])), attempts: 1 },
          );
        },
      };
      return { ipmap, asked };
    }

    it('places a Hop where IPmap puts it, says which source placed each Hop, and labels an anycast Destination', async () => {
      // Hop 6 is Milton, US in GeoLite2: implausible at 30 ms from London, but Paris is not.
      const { ipmap } = fakeIpmap({ '216.160.83.57': { kind: 'located', location: PARIS }, '1.1.1.1': { kind: 'anycast' } });
      const api = await start({ traceSource: fromLondon(), ipmap });
      const { body } = await postTrace(api, 'http://1.1.1.1/');
      const { messages } = await readEvents(api, body.links.events);

      const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
      expect(snapshot.hops.flatMap((hop) => (hop.kind === 'responding' ? [[hop.index, hop.placement]] : []))).toEqual([
        [2, { placed: true, source: 'geolite2' }],
        [4, { placed: true, source: 'geolite2' }],
        [5, { placed: false, reason: 'implausible' }], // 20 ms reaches 2000 km: Bhutan's nearest edge is too far (#45)
        [6, { placed: true, source: 'ipmap' }],
        [7, { placed: false, reason: 'anycast' }],
      ]);
      expect(snapshot.hops[5]).toMatchObject({ location: PARIS, network: { asn: 209 } });
      expect(snapshot.destination?.anycast).toBe(true);
      const completed = messages.flatMap((m) => (m.event.event === 'completed' ? [m.event.data] : []));
      expect(completed[0]?.destination?.anycast).toBe(true);
      expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    });

    it('labels only the Destination Hop anycast: a backbone Hop IPmap calls anycast is placed by its hostname (#49)', async () => {
      // The recorded IPmap answers (fake Trace Source): 66.28.4.142 and 1.1.1.1 are both anycast.
      const destination = REACHABLE.hops.at(-1);
      if (destination?.kind !== 'responding') throw new Error('the reachable recording ends at its Destination');
      const hops: RawHop[] = [
        ...REACHABLE.hops.slice(0, -1),
        { index: 6, kind: 'responding', ip: '66.28.4.142', hostname: 'be3150.rcr71.buf03.atlas.cogentco.com', rtt: rtt(8), lossPercent: 0 },
        { ...destination, index: 7, rtt: rtt(9) },
      ];
      const api = await start({ traceSource: fakeSource({ recording: { ...REACHABLE, hops } }) }, { ipmap: { enabled: true } });
      const { body } = await postTrace(api, 'http://1.1.1.1/');
      await readEvents(api, body.links.events);

      const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
      expect(snapshot.hops.slice(-2)).toMatchObject([
        { index: 6, location: { city: 'Buffalo', country: 'US' }, placement: { placed: true, source: 'hostname' } },
        { index: 7, ip: '1.1.1.1', placement: { placed: false, reason: 'anycast' } },
      ]);
      expect(snapshot.destination?.anycast).toBe(true);
    });

    it('shows the enriched Destination while the Trace is enriching, once IPmap has answered', async () => {
      const { ipmap } = fakeIpmap({ '89.160.20.128': { kind: 'anycast' } });
      // A stalled HTTP Check holds the Trace in `enriching` once every Hop is enriched.
      const traceSource = fakeSource({ recording: FROM_LONDON, stallHttpCheck: true });
      const api = await start({ traceSource, ipmap }, { httpCheckTimeoutMs: 5_000 });
      const { body } = await postTrace(api, 'http://89.160.20.128/');

      const enriching = await vi.waitFor(async () => {
        const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
        if (!snapshot.warnings.some((w) => w.code === 'ENRICHMENT_PARTIAL')) throw new Error('Hops not enriched yet');
        return snapshot;
      });
      expect(enriching.phase).toBe('enriching');
      expect(enriching.destination).toEqual({
        ip: '89.160.20.128',
        network: { asn: 29518, organisation: 'Bredband2 AB' },
        location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
        anycast: true,
      });
      await api.inject({ method: 'DELETE', url: `/api/v1/traces/${body.traceId}` });
    });

    it("asks IPmap once, for the Destination and the Responding Hops only: never an Internal Hop or the Viewer's IP", async () => {
      const { ipmap, asked } = fakeIpmap({});
      const api = await start({ traceSource: fromLondon(), ipmap });
      const res = await api.inject({
        method: 'POST',
        url: '/api/v1/traces',
        payload: { url: 'http://1.1.1.1/' },
        headers: { 'x-forwarded-for': '81.2.69.161, 104.16.0.1, 10.0.0.5' },
        remoteAddress: '127.0.0.1',
      });
      await readEvents(api, CreateTraceResponse.parse(res.json()).links.events);

      expect(asked).toEqual([['1.1.1.1', '81.2.69.142', '89.160.20.128', '67.43.156.1', '216.160.83.57']]);
    });

    it('still reaches ready when IPmap is unavailable, placing with GeoLite2 and adding IPMAP_UNAVAILABLE', async () => {
      const { ipmap } = fakeIpmap('unavailable');
      const api = await start({ traceSource: fromLondon(), ipmap });
      const { body } = await postTrace(api, 'http://1.1.1.1/');
      await readEvents(api, body.links.events);

      const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
      expect(snapshot.phase).toBe('ready');
      expect(snapshot.summary?.hopCount.placed).toBe(2);
      expect(snapshot.destination?.anycast).toBe(false);
      expect(snapshot.warnings.map((w) => [w.code, w.message])).toEqual([
        ['IPMAP_UNAVAILABLE', 'RIPE IPmap could not be reached, so Hops were placed from their hostnames and GeoLite2 alone.'],
        ['ENRICHMENT_PARTIAL', '3 of 5 Responding Hops could not be placed on the globe: they have no credible city-level location.'],
      ]);
    });

    it("places the Hops from IPmap's answers, with no IPMAP_UNAVAILABLE, when its first attempt fails and the retry succeeds (#104)", async () => {
      const recorded = recordedIpmapFetch(await loadIpmapRecording('recordings'));
      let calls = 0;
      const failingOnce: typeof fetch = (input, init) =>
        calls++ === 0 ? Promise.resolve(new Response('Bad Gateway', { status: 502 })) : recorded(input, init);
      const ipmap = createIpmap({ fetch: failingOnce, apiUrl: FAKE_IPMAP_API_URL, timeoutMs: 2000, retryDelayMs: 0, cacheSize: 100 });
      const entries: Record<string, unknown>[] = [];
      const logStream = { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) };
      const api = await start({ traceSource: fakeSource({ recording: ORIGIN_DOUBTFUL }), ipmap, logStream }, { logLevel: 'info' });
      const { body } = await postTrace(api, `http://${ORIGIN_DOUBTFUL.destinationIp}/`);
      await readEvents(api, body.links.events);

      const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
      expect(snapshot.hops.filter((hop) => hop.kind === 'responding' && hop.placement.placed && hop.placement.source === 'ipmap')).toHaveLength(3);
      expect(snapshot.warnings.map((w) => w.code)).toEqual(['ORIGIN_LOCATION_DOUBTFUL', 'ENRICHMENT_PARTIAL']);
      expect(entries.filter((entry) => entry['msg'] === 'IPmap failed; asked again')).toMatchObject([
        { level: 40, err: { message: 'IPmap answered 502' } },
      ]);
      expect(entries.find((entry) => entry['msg'] === 'IPmap answered')).toMatchObject({ attempts: 2 });
    });

    it('adds no Warning about IPmap when it is switched off', async () => {
      const api = await start({ traceSource: fromLondon() }, { ipmap: { enabled: false } });
      const { body } = await postTrace(api, 'http://1.1.1.1/');
      await readEvents(api, body.links.events);

      const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
      expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    });

    describe('placing the name servers on the Delegation Path (#94)', () => {
      const EMPTY = { city: null, country: null, point: null, accuracyRadiusKm: null };
      /** example.com's Delegation Path, measured from London, with name servers the test databases know (or don't). */
      const LONDON_PATH = {
        referrals: [
          { zone: '.', server: 'k.root-servers.net', ip: '193.0.14.129', timeMs: 2 }, // anycast in IPmap
          { zone: 'com.', server: 'a.gtld-servers.net', ip: null, timeMs: 9 }, // the Probe showed no address
          { zone: 'example.', server: 'ns.example.internal', ip: '10.0.0.53', timeMs: 1 }, // private: never looked up
          { zone: 'example.com.', server: 'ns1.example.com', ip: '89.160.20.128', timeMs: 5 }, // Paris in IPmap, ~340 km
        ],
        answer: { zone: 'example.com.', server: 'ns2.example.com', ip: '81.2.69.142', timeMs: 1, alias: null }, // London in GeoLite2
      };

      it('places a name server the way a Hop is placed, but never one IPmap finds anycast or one with no public IP', async () => {
        const { ipmap, asked } = fakeIpmap({ '193.0.14.129': { kind: 'anycast' }, '89.160.20.128': { kind: 'located', location: PARIS } });
        const api = await start({ traceSource: fromLondon({ delegationPath: LONDON_PATH }), ipmap });
        const { body } = await postTrace(api, 'https://example.com/');
        const { messages } = await readEvents(api, body.links.events);

        const streamed = messages.flatMap((m) => (m.event.event === 'delegationPath' ? [m.event.data] : []));
        expect(streamed).toHaveLength(1);
        const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
        expect(snapshot.delegationPath).toEqual(streamed[0]);
        expect(snapshot.delegationPath?.referrals.map(({ server, location, placement }) => [server, location.city, placement])).toEqual([
          ['k.root-servers.net', null, { placed: false, reason: 'anycast' }],
          ['a.gtld-servers.net', null, { placed: false, reason: 'no-location' }],
          ['ns.example.internal', null, { placed: false, reason: 'no-location' }],
          ['ns1.example.com', 'Paris', { placed: true, source: 'ipmap' }],
        ]);
        expect(snapshot.delegationPath?.answer).toMatchObject({ server: 'ns2.example.com', location: { city: 'London' }, placement: { placed: true, source: 'geolite2' } });
        expect(snapshot.delegationPath?.referrals[1]?.location).toEqual(EMPTY);
        // Only the name servers' public addresses go to IPmap, in a batch of their own after the Route's.
        expect(asked.at(-1)).toEqual(['193.0.14.129', '89.160.20.128', '81.2.69.142']);
      });

      it('checks a name server against its reply time: one GeoLite2 puts too far away is left unplaced', async () => {
        // Milton, US, at 1 ms from London.
        const delegationPath = { ...LONDON_PATH, answer: { ...LONDON_PATH.answer, ip: '216.160.83.57' } };
        const api = await start({ traceSource: fromLondon({ delegationPath }) });
        const { body } = await postTrace(api, 'https://example.com/');
        await readEvents(api, body.links.events);

        const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
        expect(snapshot.delegationPath?.answer).toMatchObject({ location: { city: 'Milton' }, placement: { placed: false, reason: 'implausible' } });
      });

      it('places no name server when IPmap is unavailable, since none can then be known not to be anycast', async () => {
        const { ipmap } = fakeIpmap('unavailable');
        const api = await start({ traceSource: fromLondon({ delegationPath: LONDON_PATH }), ipmap });
        const { body } = await postTrace(api, 'https://example.com/');
        await readEvents(api, body.links.events);

        const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
        const path = snapshot.delegationPath;
        const replies = path === null ? [] : [...path.referrals, path.answer];
        expect(replies).toHaveLength(5);
        // Even the London answer GeoLite2 would place: else a root server would be drawn where GeoLite2 guesses.
        expect(replies.map(({ location, placement }) => [location, placement])).toEqual(
          replies.map(() => [EMPTY, { placed: false, reason: 'no-location' }]),
        );
      });

      it('adds no Warning for a name server left unplaced', async () => {
        const { ipmap } = fakeIpmap({ '193.0.14.129': { kind: 'anycast' } });
        const api = await start({ traceSource: fromLondon({ delegationPath: LONDON_PATH }), ipmap });
        const { body } = await postTrace(api, 'https://example.com/');
        await readEvents(api, body.links.events);

        const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
        expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
        expect(snapshot.warnings[0]?.message).toContain('Responding Hops');
      });
    });
  });

  describe("checking the Origin's stated location against the Route (#54)", () => {
    async function traceFromTheWrongProbe(ipmapEnabled: boolean) {
      const api = await start({ traceSource: fakeSource({ recording: ORIGIN_DOUBTFUL }) }, { ipmap: { enabled: ipmapEnabled } });
      // The live Trace's Destination, traced as an IP literal so IPmap's recorded answer for it applies.
      const { body } = await postTrace(api, `http://${ORIGIN_DOUBTFUL.destinationIp}/`);
      const { messages } = await readEvents(api, body.links.events);
      return { messages, snapshot: Trace.parse((await getTrace(api, body.traceId)).json()) };
    }

    it('raises ORIGIN_LOCATION_DOUBTFUL and places 5 of the 6 Responding Hops the live Trace left Unplaced', async () => {
      const { snapshot } = await traceFromTheWrongProbe(true);

      expect(snapshot.hops.filter((hop) => hop.kind === 'responding')).toMatchObject([
        { index: 5, location: { city: 'Buffalo' }, placement: { placed: true, source: 'hostname' } },
        { index: 6, location: { city: 'Chicago' }, placement: { placed: true, source: 'hostname' } },
        { index: 7, location: { city: 'Chicago' }, placement: { placed: true, source: 'ipmap' } },
        { index: 8, location: { city: 'Chicago' }, placement: { placed: true, source: 'ipmap' } },
        { index: 9, location: { city: 'Chicago' }, placement: { placed: true, source: 'ipmap' } },
        { index: 10, placement: { placed: false, reason: 'anycast' } },
      ]);
      expect(snapshot.summary?.hopCount.placed).toBe(5);
      expect(snapshot.warnings.map((w) => [w.code, w.message])).toEqual([
        ['ORIGIN_LOCATION_DOUBTFUL', "The Probe's stated location (Los Angeles) doesn't match its Route; Hops were checked against Chicago instead."],
        ['ENRICHMENT_PARTIAL', '1 of 6 Responding Hops could not be placed on the globe: they have no credible city-level location.'],
      ]);
    });

    it("keeps Globalping's stated Origin, so the page claims no more than it knows", async () => {
      const { snapshot } = await traceFromTheWrongProbe(true);

      expect(snapshot.origin).toEqual(ORIGIN_DOUBTFUL.origin);
    });

    it('raises the Warning before any Hop is sent again enriched', async () => {
      const { messages } = await traceFromTheWrongProbe(true);
      const events = messages.map(({ event }) => event);

      const warningAt = events.findIndex((event) => event.event === 'warning' && event.data.code === 'ORIGIN_LOCATION_DOUBTFUL');
      const firstEnrichedAt = events.findIndex((event) => event.event === 'hop' && event.data.kind === 'responding' && event.data.enriched);
      expect(warningAt).toBeGreaterThan(-1);
      expect(warningAt).toBeLessThan(firstEnrichedAt);
    });

    it('trusts the stated location when IPmap locates no Hop: then no Hop of this Route is placed', async () => {
      const { snapshot } = await traceFromTheWrongProbe(false);

      expect(snapshot.summary?.hopCount.placed).toBe(0);
      expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
    });
  });

  it("looks the Viewer's country up in GeoLite2 to choose the Probe", async () => {
    const spy = spyingSource(fakeSource());
    const api = await start({ traceSource: spy.source });
    const res = await api.inject({
      method: 'POST',
      url: '/api/v1/traces',
      payload: { url: 'https://example.com/' },
      // The client is 81.2.69.142 (London in the test database), behind Render's three proxies.
      headers: { 'x-forwarded-for': '81.2.69.142, 104.16.0.1, 10.0.0.5' },
      remoteAddress: '127.0.0.1',
    });
    await readEvents(api, CreateTraceResponse.parse(res.json()).links.events);

    expect(spy.requests.map((request) => request.viewerCountry)).toEqual(['GB']);
  });
});

describe('without the GeoLite2 databases', () => {
  const missing = { cityPath: '/no/such/GeoLite2-City.mmdb', asnPath: '/no/such/GeoLite2-ASN.mmdb' };

  it('refuses to start in production', async () => {
    await expect(
      composeApp({ ...config, nodeEnv: 'production', traceSource: 'globalping', geolite: missing }, { dnsClient: () => fakeDnsClient(ZONE) }),
    ).rejects.toThrow(/GeoLite2/);
  });

  it('starts in development with one warning, and places a Hop only by its hostname: the rest are no-location, with ENRICHMENT_PARTIAL', async () => {
    const entries: Record<string, unknown>[] = [];
    const logStream = { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) };
    const api = await start({ logStream }, { nodeEnv: 'development', logLevel: 'warn', geolite: missing });
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    expect(entries.filter((entry) => String(entry['msg']).includes('GeoLite2'))).toHaveLength(1);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    const responding = snapshot.hops.filter((hop) => hop.kind === 'responding');
    expect(responding.map((hop) => hop.placement)).toEqual([
      { placed: false, reason: 'no-location' }, { placed: true, source: 'hostname' }, { placed: false, reason: 'no-location' },
    ]);
    expect(snapshot.warnings.map((w) => w.code)).toEqual(['ENRICHMENT_PARTIAL']);
  });
});

describe('abuse limits (#22, security.md §7)', () => {
  function logCapture() {
    const entries: Record<string, unknown>[] = [];
    return { entries, logStream: { write: (line: string) => void entries.push(JSON.parse(line) as Record<string, unknown>) } };
  }

  it('refuses a second running Trace from the same IP with 429 CONCURRENT_TRACE and Retry-After, but not another IP', async () => {
    const api = await start({ dnsClient: () => hangingDnsClient() }, { limits: SPEC_LIMITS });
    await postTrace(api, 'https://example.com/', '198.51.100.1');

    const refused = await tryPostTrace(api, 'https://example.com/', '198.51.100.1');
    expect(refused.statusCode).toBe(429);
    expect(refused.headers['content-type']).toContain('application/problem+json');
    expect(refused.json()).toMatchObject({ status: 429, code: 'CONCURRENT_TRACE' });
    expect(refused.headers['retry-after']).toBe('60');
    expect((await tryPostTrace(api, 'https://example.com/', '198.51.100.2')).statusCode).toBe(202);
  });

  it('refuses a fourth Trace in a minute with 429 RATE_LIMITED, retrying when the first leaves the window', async () => {
    const clock = manualClock();
    const api = await start({ now: clock.now }, { limits: SPEC_LIMITS });
    for (let i = 0; i < 3; i += 1) {
      const { body } = await postTrace(api, 'https://example.com/');
      await readEvents(api, body.links.events);
      clock.advance(10_000);
    }

    const refused = await tryPostTrace(api, 'https://example.com/');
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(refused.headers['retry-after']).toBe('30');
  });

  it('refuses everyone past the app-wide hourly cap with 429 CAPACITY_EXCEEDED', async () => {
    const api = await start({}, { limits: { ...SPEC_LIMITS, perHour: 1 } });
    const { body } = await postTrace(api, 'https://example.com/', '198.51.100.1');
    await readEvents(api, body.links.events);

    const refused = await tryPostTrace(api, 'https://example.com/', '198.51.100.2');
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'CAPACITY_EXCEEDED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts only accepted Traces: refused URLs use up none of the limit', async () => {
    const api = await start({}, { limits: { ...SPEC_LIMITS, perIpPerMinute: 1 } });
    for (let i = 0; i < 3; i += 1) expect((await tryPostTrace(api, 'ftp://example.com/')).statusCode).toBe(400);
    expect((await tryPostTrace(api, 'https://example.com/')).statusCode).toBe(202);
  });

  it.each([
    ['ready', 'https://example.com/', { timeout: false }],
    ['failed', 'https://servfail.example/', { timeout: false }],
    ['timed out', 'https://example.com/', { timeout: true }],
  ] as const)('frees the running slot once the Trace has %s', async (_, url, { timeout }) => {
    const api = await start(timeout ? { dnsClient: () => hangingDnsClient() } : {}, { limits: SPEC_LIMITS, ...(timeout ? { traceTimeoutMs: 20 } : {}) });
    const { body } = await postTrace(api, url);
    await readEvents(api, body.links.events);
    await delay(0);

    expect((await tryPostTrace(api, 'https://example.com/')).statusCode).toBe(202);
  });

  it('frees the running slot when the run crashes', async () => {
    let calls = 0;
    const clockThatBreaks = () => {
      calls += 1;
      if (calls > 3) throw new Error('clock broke');
      return new Date('2026-12-13T10:00:00.000Z');
    };
    const api = await start({ now: clockThatBreaks }, { limits: SPEC_LIMITS });
    await postTrace(api, 'https://servfail.example/');
    await delay(20);
    calls = -100;

    expect((await tryPostTrace(api, 'https://example.com/')).statusCode).toBe(202);
  });

  it('refuses a fourth open event stream from one IP with 429 RATE_LIMITED and no Retry-After, until one closes', async () => {
    const api = await start({ dnsClient: () => hangingDnsClient() }, { limits: SPEC_LIMITS });
    const { body } = await postTrace(api, 'https://example.com/');
    const open = [1, 2, 3].map(() => readEvents(api, body.links.events));
    await delay(10);

    const refused = await api.inject({ method: 'GET', url: body.links.events });
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(refused.headers['retry-after']).toBeUndefined();
    const other = await api.inject({ method: 'GET', url: `/api/v1/traces/${body.traceId}`, remoteAddress: '198.51.100.9' });
    expect(other.statusCode).toBe(200);

    expect((await deleteTrace(api, body.traceId)).statusCode).toBe(204);
    await Promise.all(open);
  });

  it('refuses a request body over 4 KB with 413 PAYLOAD_TOO_LARGE', async () => {
    const api = await start();
    const res = await tryPostTrace(api, `https://example.com/${'a'.repeat(5000)}`);
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('keeps at most TRACE_STORE_CAPACITY Traces, evicting the oldest finished one first', async () => {
    const api = await start({}, { traceStoreCapacity: 2 });
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { body } = await postTrace(api, 'https://example.com/');
      await readEvents(api, body.links.events);
      ids.push(body.traceId);
    }

    expect((await getTrace(api, ids[0] ?? '')).statusCode).toBe(404);
    expect((await getTrace(api, ids[1] ?? '')).statusCode).toBe(200);
    expect((await getTrace(api, ids[2] ?? '')).statusCode).toBe(200);
  });

  it('refuses a new Trace with 429 CAPACITY_EXCEEDED when every stored Trace is still running', async () => {
    const api = await start({ dnsClient: () => hangingDnsClient() }, { traceStoreCapacity: 2 });
    await postTrace(api, 'https://example.com/');
    await postTrace(api, 'https://example.com/');

    const refused = await tryPostTrace(api, 'https://example.com/');
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ code: 'CAPACITY_EXCEEDED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('logs the Viewer only as a 12-digit salted hash, the same for one IP, never the IP itself', async () => {
    const { entries, logStream } = logCapture();
    const api = await start({ logStream }, { logLevel: 'info', limits: { ...SPEC_LIMITS, perIpPerMinute: 1 } });
    const { body } = await postTrace(api, 'https://example.com/', '198.51.100.77');
    await readEvents(api, body.links.events);
    await tryPostTrace(api, 'https://example.com/', '198.51.100.77');

    const started = entries.find((entry) => entry['msg'] === 'Trace started');
    const refused = entries.find((entry) => entry['msg'] === 'Trace refused');
    expect(started?.['viewer']).toMatch(/^[0-9a-f]{12}$/);
    expect(refused).toMatchObject({ viewer: started?.['viewer'], code: 'RATE_LIMITED' });
    expect(JSON.stringify(entries)).not.toContain('198.51.100.77');
  });
});

describe('DELETE /api/v1/traces/:id (#22)', () => {
  it('cancels a running Trace: 204, the Trace Source is aborted, no further event, the stream closes and the Trace is gone', async () => {
    const dns = hangingDnsClient();
    const api = await start({ dnsClient: () => dns }, { limits: SPEC_LIMITS });
    const { body } = await postTrace(api, 'https://example.com/');
    const pending = readEvents(api, body.links.events);
    await delay(10);

    expect((await deleteTrace(api, body.traceId)).statusCode).toBe(204);
    const { messages } = await pending;
    expect(messages.map((m) => m.event.event)).toEqual(['phase']);
    expect(dns.cancelled).toBe(true);
    expect((await getTrace(api, body.traceId)).statusCode).toBe(404);
  });

  it('frees the running slot at once, before the run has settled, so the next Trace from that IP is accepted', async () => {
    // A source that ignores the abort: the cancelled run stays unsettled until its origin is let go.
    let letOriginGo = () => {};
    const origin = new Promise<OriginChoice>((_resolve, reject) => {
      letOriginGo = () => {
        reject(new Error('let go'));
      };
    });
    const held: TraceSource = {
      kind: 'fake',
      start: () => ({
        origin,
        hops: (async function* () {})(),
        httpCheck: Promise.resolve(null),
        httpCheckWarnings: [],
        delegationPath: Promise.resolve(null),
      }),
    };
    const api = await start({ traceSource: held }, { limits: SPEC_LIMITS });
    const { body } = await postTrace(api, 'https://example.com/');
    await vi.waitFor(async () => {
      expect((await getTrace(api, body.traceId)).json<Trace>().phase).toBe('tracing');
    });

    await deleteTrace(api, body.traceId);
    const next = await tryPostTrace(api, 'https://example.com/');
    letOriginGo();

    expect(next.statusCode).toBe(202);
  });

  it('forgets a finished Trace early and still answers 204', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/');
    await readEvents(api, body.links.events);

    expect((await deleteTrace(api, body.traceId)).statusCode).toBe(204);
    expect((await getTrace(api, body.traceId)).statusCode).toBe(404);
  });

  it('answers 404 TRACE_NOT_FOUND for an unknown Trace', async () => {
    const api = await start();
    const res = await deleteTrace(api, '00000000-0000-4000-8000-000000000000');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'TRACE_NOT_FOUND' });
  });
});
