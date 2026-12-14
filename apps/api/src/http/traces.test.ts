import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { CreateTraceResponse, Trace, TraceEvent } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import {
  fakeDnsClient,
  gatedDnsClient,
  hangingDnsClient,
  type FakeZoneEntry,
} from '../dns/fake-dns-client.js';
import { composeApp, type ComposeOptions } from '../compose.js';

const config: Config = {
  nodeEnv: 'test',
  port: 0,
  corsAllowedOrigins: ['https://voyager-web.onrender.com'],
  trustProxyHops: 3,
  logLevel: 'silent',
  version: 'test',
  traceTimeoutMs: 60_000,
  traceTtlMs: 600_000,
  apiHostname: 'voyager-api.example.net',
};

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
  app = await composeApp({ ...config, ...overrides }, { dnsClient: () => fakeDnsClient(ZONE), ...options });
  return app;
}

async function postTrace(api: FastifyInstance, url: string) {
  const res = await api.inject({ method: 'POST', url: '/api/v1/traces', payload: { url } });
  return { res, body: CreateTraceResponse.parse(res.json()) };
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
  it('streams resolving → dns → ready → completed and ends ready with the DNS result', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://example.com/path#frag');
    const { res, messages } = await readEvents(api, body.links.events);

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toBe('no-cache, no-transform');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(messages.map((m) => m.id)).toEqual([1, 2, 3, 4]);
    expect(messages.map((m) => m.event.event)).toEqual(['phase', 'dns', 'phase', 'completed']);
    expect(messages[0]?.event.data).toMatchObject({ phase: 'resolving' });
    expect(messages[1]?.event.data).toMatchObject({
      resolver: 'Voyager API (us-east)',
      destinationIp: '93.184.215.14',
      records: [
        { type: 'A', value: '93.184.215.14', ttl: 300 },
        { type: 'AAAA', value: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', ttl: 300 },
      ],
    });
    expect(messages[2]?.event.data).toMatchObject({ phase: 'ready' });

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(messages[3]?.event.data).toEqual(snapshot);
    expect(snapshot).toMatchObject({
      id: body.traceId,
      phase: 'ready',
      target: { url: 'https://example.com/path', hostname: 'example.com', scheme: 'https' },
      destination: { ip: '93.184.215.14' },
      warnings: [],
      failure: null,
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
    expect(messages.map((m) => m.event.event)).toEqual(['phase', 'phase', 'completed']);
    expect(messages[1]?.event.data).toMatchObject({ phase: 'ready' });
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

    expect(messages.map((m) => m.event.event)).toEqual(['phase', 'dns', 'warning', 'phase', 'completed']);
    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.destination?.ip).toBe('93.184.215.20');
    expect(snapshot.dns?.records[0]).toEqual({ type: 'CNAME', value: 'example.org', ttl: null });
    expect(snapshot.warnings).toEqual([expect.objectContaining({ code: 'MULTIPLE_DESTINATIONS' })]);
  });

  it('traces the first allowed A record and raises no warning when the others are blocked', async () => {
    const api = await start();
    const { body } = await postTrace(api, 'https://mixed.example');
    await readEvents(api, body.links.events);

    const snapshot = Trace.parse((await getTrace(api, body.traceId)).json());
    expect(snapshot.destination?.ip).toBe('93.184.215.30');
    expect(snapshot.warnings).toEqual([]);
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
      if (calls > 1) throw new Error('clock broke');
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

    expect(messages.map((m) => m.event.event)).toEqual(['phase', 'dns', 'phase', 'completed']);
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

    const resumed = await readEvents(api, body.links.events, { 'last-event-id': '2' });
    expect(resumed.messages.map((m) => m.id)).toEqual([3, 4]);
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
