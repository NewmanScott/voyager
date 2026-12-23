import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CountryCode, type RawHop } from '@voyager/contracts';
import type { AllowedIp } from '../ip-policy/ip-policy.js';
import { classify } from '../ip-policy/ip-policy.js';
import {
  FAKE_GLOBALPING_API_URL,
  fakeGlobalpingFetch,
  inProgressPoll,
  loadGlobalpingExchanges,
  type GlobalpingExchange,
} from './fake-globalping-fetch.js';
import { GlobalpingTraceSource, type GlobalpingTraceSourceOptions } from './globalping-trace-source.js';
import { TraceSourceUnavailable, UnusableDelegationPath, type TraceRun, type TraceSourceRequest } from './trace-source.js';

const REACHABLE = await loadGlobalpingExchanges('reachable');
const VIEWER_COUNTRY = await loadGlobalpingExchanges('viewer-country');
const NO_PROBE_IN_COUNTRY = await loadGlobalpingExchanges('no-probe-in-country');
const NOT_REACHED = await loadGlobalpingExchanges('not-reached');
const BEHIND_CDN = await loadGlobalpingExchanges('behind-cdn');
const HTTP_CHECK = await loadGlobalpingExchanges('http-check');
const HTTP_REDIRECT = await loadGlobalpingExchanges('http-redirect');
const HOST_OVERRIDE_REJECTED = await loadGlobalpingExchanges('host-override-rejected');
const DELEGATION_PATH = await loadGlobalpingExchanges('delegation-path');

/** The recorded run's requests, as the fake receives them with no token. */
const recordedRequests = (exchanges: readonly GlobalpingExchange[]) =>
  exchanges.map(({ request }) => ({ ...request, authorization: null }));

/** The last recorded response with the given status: for building failures from real bodies. */
function finishedMeasurement(exchanges: readonly GlobalpingExchange[]): GlobalpingExchange {
  const last = exchanges.at(-1);
  if (!last) throw new Error('empty recording');
  return last;
}

function allowed(ip: string): AllowedIp {
  const result = classify(ip);
  if (!result.allowed) throw new Error(`${ip} is blocked`);
  return result.ip;
}

function source(exchanges: readonly GlobalpingExchange[], options: Partial<GlobalpingTraceSourceOptions> = {}) {
  const fake = fakeGlobalpingFetch(exchanges);
  const waits: number[] = [];
  const traceSource = new GlobalpingTraceSource({
    apiUrl: FAKE_GLOBALPING_API_URL,
    token: null,
    defaultProbeLocation: 'Virginia+US',
    fetch: fake.fetch,
    wait: async (ms) => {
      waits.push(ms);
    },
    ...options,
  });
  return { traceSource, requests: fake.requests, httpRequests: fake.httpRequests, dnsRequests: fake.dnsRequests, waits };
}

function start(
  traceSource: GlobalpingTraceSource,
  {
    destination = '1.1.1.1',
    hostname = 'one.one.one.one',
    scheme = 'https',
    path = '/',
    delegationHostname = null,
    viewerCountry = null,
    signal = new AbortController().signal,
    httpCheckSignal,
    delegationPathSignal,
  }: Partial<Omit<TraceSourceRequest, 'destinationIp'>> & { destination?: string } = {},
): TraceRun {
  return traceSource.start({
    destinationIp: allowed(destination),
    hostname,
    scheme,
    path,
    delegationHostname,
    viewerCountry,
    signal,
    httpCheckSignal: httpCheckSignal ?? signal,
    delegationPathSignal: delegationPathSignal ?? signal,
  });
}

async function collect(hops: AsyncIterable<RawHop>): Promise<RawHop[]> {
  const all: RawHop[] = [];
  for await (const hop of hops) all.push(hop);
  return all;
}

describe('GlobalpingTraceSource: choosing the Probe', () => {
  it('runs mtr against the Destination IP from a Probe in the Viewer country, with no Warning', async () => {
    const { traceSource, requests } = source(VIEWER_COUNTRY.exchanges);
    const run = start(traceSource, { viewerCountry: CountryCode.parse('DE') });
    const { origin, warnings } = await run.origin;
    await collect(run.hops);

    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/measurements',
      body: { type: 'mtr', target: '1.1.1.1', locations: [{ country: 'DE' }], limit: 1 },
      authorization: null,
    });
    expect(origin.location.country).toBe('DE');
    expect(warnings).toEqual([]);
  });

  it('falls back to DEFAULT_PROBE_LOCATION with PROBE_LOCATION_FALLBACK when the Viewer country has no Probe', async () => {
    const { traceSource, requests } = source(NO_PROBE_IN_COUNTRY.exchanges);
    const run = start(traceSource, { viewerCountry: CountryCode.parse('AQ') });
    const { origin, warnings } = await run.origin;
    await collect(run.hops);

    expect(requests.slice(0, 2).map((request) => request.body)).toEqual([
      { type: 'mtr', target: '1.1.1.1', locations: [{ country: 'AQ' }], limit: 1 },
      { type: 'mtr', target: '1.1.1.1', locations: [{ magic: 'Virginia+US' }], limit: 1 },
    ]);
    expect(origin.label).toBe('Globalping probe, Ashburn, US (AS31898)');
    expect(warnings).toEqual([
      {
        code: 'PROBE_LOCATION_FALLBACK',
        message: "No Probe was found in the Viewer's country, so the Route was measured from the default location (Virginia+US).",
      },
    ]);
  });

  it('measures from DEFAULT_PROBE_LOCATION with PROBE_LOCATION_FALLBACK when the Viewer country is unknown', async () => {
    const { traceSource, requests } = source(REACHABLE.exchanges);
    const run = start(traceSource);
    const { warnings } = await run.origin;
    await collect(run.hops);

    expect(requests[0]?.body).toEqual({ type: 'mtr', target: '1.1.1.1', locations: [{ magic: 'Virginia+US' }], limit: 1 });
    expect(warnings.map((warning) => warning.code)).toEqual(['PROBE_LOCATION_FALLBACK']);
    expect(warnings[0]?.message).toMatch(/country is unknown/);
  });

  it('is unavailable when no Probe is available at DEFAULT_PROBE_LOCATION either', async () => {
    const noProbes = NO_PROBE_IN_COUNTRY.exchanges.slice(0, 1);
    const { traceSource } = source(noProbes);
    const run = start(traceSource, { viewerCountry: CountryCode.parse('AQ') });

    await expect(run.origin).rejects.toThrow(TraceSourceUnavailable);
    await expect(collect(run.hops)).rejects.toThrow(/no Probe available at Virginia\+US/);
  });
});

describe('GlobalpingTraceSource: talking to Globalping', () => {
  it('sends GLOBALPING_TOKEN as a bearer token on every request when one is set', async () => {
    const { traceSource, requests, httpRequests } = source(HTTP_CHECK.exchanges, { token: 'test-token' });
    const run = start(traceSource, { path: '/help/?lang=en' });
    await collect(run.hops);
    await run.httpCheck;

    const all = [...requests, ...httpRequests];
    expect(httpRequests.length).toBeGreaterThan(0);
    expect(all.map((request) => request.authorization)).toEqual(all.map(() => 'Bearer test-token'));
  });

  it('polls with the last ETag, waiting 500 ms after each response, until the measurement finishes', async () => {
    const { traceSource, requests, waits } = source(REACHABLE.exchanges);
    await collect(start(traceSource).hops);

    expect(requests).toEqual(recordedRequests(REACHABLE.exchanges));
    const polls = requests.filter((request) => request.method === 'GET').length;
    expect(waits).toEqual(Array.from({ length: polls - 1 }, () => 500));
  });

  it('stops polling as soon as the Trace is aborted', async () => {
    const controller = new AbortController();
    const { traceSource, requests } = source(REACHABLE.exchanges, {
      wait: async () => {
        controller.abort(new Error('Trace cancelled'));
        controller.signal.throwIfAborted();
      },
    });
    const run = start(traceSource, { signal: controller.signal });

    await expect(collect(run.hops)).rejects.toThrow('Trace cancelled');
    expect(requests).toHaveLength(2);
  });

  it('is unavailable when the quota or rate limit is reached (429)', async () => {
    const quota: GlobalpingExchange = {
      request: { method: 'POST', path: '/measurements' },
      response: { status: 429, etag: null, body: { error: { type: 'rate_limit_exceeded', message: 'API rate limit exceeded.' } } },
    };
    const run = start(source([quota]).traceSource);

    await expect(run.origin).rejects.toThrow(TraceSourceUnavailable);
    await expect(collect(run.hops)).rejects.toThrow(/rate limit or quota.*429 rate_limit_exceeded/);
  });

  it('is unavailable when Globalping answers with a server error', async () => {
    const broken: GlobalpingExchange = { request: { method: 'POST', path: '/measurements' }, response: { status: 503, etag: null } };
    const run = start(source([broken]).traceSource);

    await expect(collect(run.hops)).rejects.toThrow(TraceSourceUnavailable);
    await expect(run.origin).rejects.toThrow(/503/);
  });

  it('is unavailable when Globalping cannot be reached', async () => {
    const run = start(source([]).traceSource);

    await expect(run.origin).rejects.toThrow(TraceSourceUnavailable);
    await expect(collect(run.hops)).rejects.toThrow('Globalping could not be reached.');
  });

  it('is unavailable when Globalping sends a measurement it does not recognise', async () => {
    const [created] = REACHABLE.exchanges;
    if (!created) throw new Error('empty recording');
    const garbled: GlobalpingExchange = {
      request: { method: 'GET', path: '/measurements/x' },
      response: { status: 200, etag: null, body: { status: 'exploded' } },
    };
    const run = start(source([created, garbled]).traceSource);

    await expect(collect(run.hops)).rejects.toThrow(/unexpected measurement/);
  });

  it('never sends GLOBALPING_TOKEN anywhere but the Authorization header', async () => {
    const { traceSource, requests } = source([], { token: 'test-token' });
    const run = start(traceSource);
    const error: unknown = await run.origin.catch((reason: unknown) => reason);

    expect(String(error)).not.toContain('test-token');
    expect(requests.map((request) => request.authorization)).toEqual(['Bearer test-token']);
    expect(JSON.stringify(requests.map((request) => [request.path, request.body]))).not.toContain('test-token');
  });
});

describe('GlobalpingTraceSource: parsing the recorded Route', () => {
  it('names the Probe it measured from as the Origin', async () => {
    const { origin } = await start(source(REACHABLE.exchanges).traceSource).origin;

    expect(origin).toEqual({
      kind: 'probe',
      label: 'Globalping probe, Ashburn, US (AS31898)',
      network: { asn: 31898, organisation: 'Oracle' },
      location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: null },
    });
  });

  it('parses every mtr hop into the shared Hop model, in TTL order, with RTTs from the replies', async () => {
    const hops = await collect(start(source(REACHABLE.exchanges).traceSource).hops);

    expect(hops.map((hop) => hop.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(hops[1]).toEqual({
      index: 2,
      kind: 'responding',
      ip: '129.213.6.72',
      hostname: null,
      rtt: { minMs: 0.636, avgMs: 0.654, maxMs: 0.679, samples: 3 },
      lossPercent: 0,
    });
    expect(hops[2]).toEqual({ index: 3, kind: 'silent', lossPercent: 100 });
    expect(hops[5]).toEqual({
      index: 6,
      kind: 'responding',
      ip: '1.1.1.1',
      hostname: 'one.one.one.one',
      rtt: { minMs: 0.788, avgMs: 0.804, maxMs: 0.814, samples: 3 },
      lossPercent: 0,
    });
  });

  it("drops mtr's local _gateway alias, which is not the Hop's reverse DNS", async () => {
    const hops = await collect(start(source(REACHABLE.exchanges).traceSource).hops);

    expect(hops[0]).toMatchObject({ kind: 'responding', ip: '140.91.196.150', hostname: null });
  });

  it('keeps a Route that ends before the Destination answers, with its Silent Hops', async () => {
    const run = start(source(NOT_REACHED.exchanges).traceSource, { destination: '20.70.246.20' });
    const hops = await collect(run.hops);

    expect(hops).toHaveLength(17);
    expect(hops.filter((hop) => hop.kind === 'silent').map((hop) => hop.index)).toEqual([3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17]);
    expect(hops.at(-2)).toMatchObject({ index: 16, kind: 'responding', ip: '51.10.5.2' });
  });

  it('reaches a Destination on a CDN edge in four Hops', async () => {
    const run = start(source(BEHIND_CDN.exchanges).traceSource, { destination: '146.75.29.57' });
    const hops = await collect(run.hops);

    expect(hops.map((hop) => (hop.kind === 'responding' ? [hop.ip, hop.hostname] : hop.kind))).toEqual([
      ['140.91.196.154', null],
      ['103.244.50.203', null],
      ['103.244.50.202', null],
      ['146.75.29.57', null],
    ]);
  });

  it('yields the Hops a failed mtr found, then is unavailable', async () => {
    const finished = finishedMeasurement(REACHABLE.exchanges);
    const body = z
      .object({ results: z.array(z.object({ result: z.object({ hops: z.array(z.unknown()) }).loose() }).loose()) })
      .loose()
      .parse(finished.response.body);
    const [first] = body.results;
    if (!first) throw new Error('no result');
    const failed: GlobalpingExchange = {
      ...finished,
      response: {
        ...finished.response,
        body: { ...body, results: [{ ...first, result: { ...first.result, status: 'failed', hops: first.result.hops.slice(0, 2) } }] },
      },
    };
    const [created] = REACHABLE.exchanges;
    if (!created) throw new Error('empty recording');
    const run = start(source([created, failed]).traceSource);

    const hops: RawHop[] = [];
    await expect(
      (async () => {
        for await (const hop of run.hops) hops.push(hop);
      })(),
    ).rejects.toThrow(/mtr ended as failed/);
    expect(hops.map((hop) => hop.index)).toEqual([1, 2]);
  });

});

/** The Hops a run yields before it throws, and what it threw. */
async function collectUntilFailure(hops: AsyncIterable<RawHop>): Promise<{ hops: RawHop[]; error: unknown }> {
  const all: RawHop[] = [];
  try {
    for await (const hop of hops) all.push(hop);
  } catch (error) {
    return { hops: all, error };
  }
  throw new Error('the run did not fail');
}

describe('GlobalpingTraceSource: a measurement that stops partway (architecture.md §3.3)', () => {
  const [created] = REACHABLE.exchanges;
  if (!created) throw new Error('empty recording');
  const broken: GlobalpingExchange = { request: { method: 'GET', path: '/measurements/x' }, response: { status: 503, etag: null } };

  it('yields the Hops that have answered so far when Globalping fails mid-poll, then is unavailable', async () => {
    const run = start(source([created, inProgressPoll(finishedMeasurement(REACHABLE.exchanges), 4), broken]).traceSource);
    const { hops, error } = await collectUntilFailure(run.hops);

    expect(hops.map((hop) => [hop.index, hop.kind])).toEqual([
      [1, 'responding'],
      [2, 'responding'],
      [3, 'silent'],
      [4, 'responding'],
    ]);
    expect(error).toBeInstanceOf(TraceSourceUnavailable);
    expect(String(error)).toMatch(/503/);
  });

  it('yields no Hop when Globalping fails before any TTL has answered', async () => {
    const [, noHopsYet] = REACHABLE.exchanges;
    if (!noHopsYet) throw new Error('short recording');
    const run = start(source([created, noHopsYet, inProgressPoll(finishedMeasurement(REACHABLE.exchanges), 0), broken]).traceSource);
    const { hops, error } = await collectUntilFailure(run.hops);

    expect(hops).toEqual([]);
    expect(error).toBeInstanceOf(TraceSourceUnavailable);
  });

  it('yields the Hops that have answered so far when the Trace is aborted mid-poll, then passes the abort on', async () => {
    const controller = new AbortController();
    const { traceSource } = source([created, inProgressPoll(finishedMeasurement(REACHABLE.exchanges), 4)], {
      wait: async () => {
        controller.abort(new Error('Trace timed out'));
        controller.signal.throwIfAborted();
      },
    });
    const run = start(traceSource, { signal: controller.signal });
    const { hops, error } = await collectUntilFailure(run.hops);

    expect(hops.map((hop) => hop.index)).toEqual([1, 2, 3, 4]);
    expect(String(error)).toMatch('Trace timed out');
  });
});

/** The recorded run's exchanges with `replace` in place of the one that matches `which`. */
function replacing(
  exchanges: readonly GlobalpingExchange[],
  which: (exchange: GlobalpingExchange) => boolean,
  ...replace: GlobalpingExchange[]
): GlobalpingExchange[] {
  const at = exchanges.findIndex(which);
  if (at === -1) throw new Error('no such exchange');
  return [...exchanges.slice(0, at), ...replace, ...exchanges.slice(at + 1)];
}

const isHttpPost = (exchange: GlobalpingExchange) => exchange.request.method === 'POST' && z.object({ type: z.literal('http') }).safeParse(exchange.request.body).success;

/** The recorded `http` measurement of a run, as polled. */
function httpPoll(exchanges: readonly GlobalpingExchange[]): GlobalpingExchange {
  const created = exchanges.find(isHttpPost);
  const id = z.object({ id: z.string() }).parse(created?.response.body).id;
  const poll = exchanges.find((exchange) => exchange.request.path === `/measurements/${id}`);
  if (!poll) throw new Error('the http measurement was not polled');
  return poll;
}

const HttpPollBody = z
  .object({ results: z.array(z.object({ result: z.object({}).loose() }).loose()).min(1) })
  .loose();

/** `poll` with its measurement and its one result rewritten. */
function rewrittenHttpPoll(poll: GlobalpingExchange, status: string, result: Record<string, unknown>): GlobalpingExchange {
  const body = HttpPollBody.parse(poll.response.body);
  const [first] = body.results;
  return { ...poll, response: { ...poll.response, body: { ...body, status, results: [{ ...first, result }] } } };
}

describe('GlobalpingTraceSource: the HTTP Check (#20)', () => {
  const recordedHttpPost = HTTP_CHECK.exchanges.find(isHttpPost);

  it("creates an http measurement on the mtr measurement's Probe, against the Destination IP with the Target's Host, scheme, path and query", async () => {
    const { traceSource, httpRequests } = source(HTTP_CHECK.exchanges);
    const run = start(traceSource, { path: '/help/?lang=en' });
    await run.httpCheck;

    const mtrId = z.object({ id: z.string() }).parse(HTTP_CHECK.exchanges[0]?.response.body).id;
    expect(httpRequests[0]?.body).toEqual({
      type: 'http',
      target: '1.1.1.1',
      locations: mtrId,
      measurementOptions: {
        protocol: 'HTTPS',
        request: { method: 'HEAD', path: '/help/', query: 'lang=en', host: 'one.one.one.one' },
      },
    });
    expect(httpRequests[0]).toEqual({ ...recordedHttpPost?.request, authorization: null });
  });

  it('runs alongside the Route: the HTTP Check settles while the mtr is still being polled', async () => {
    const { traceSource, requests } = source(HTTP_CHECK.exchanges, {
      // The mtr never gets past its first poll.
      wait: (_ms, signal) => delay(2 ** 31 - 1, undefined, { signal }),
    });
    const controller = new AbortController();
    const run = start(traceSource, { path: '/help/?lang=en', signal: controller.signal, httpCheckSignal: new AbortController().signal });

    await expect(run.httpCheck).resolves.toMatchObject({ outcome: 'ok' });
    expect(requests.filter((request) => request.method === 'GET')).toHaveLength(1);
    controller.abort(new Error('done'));
    await expect(collect(run.hops)).rejects.toThrow(/aborted/);
  });

  it('reports the status code, protocol and timing breakdown of the response', async () => {
    const run = start(source(HTTP_CHECK.exchanges).traceSource, { path: '/help/?lang=en' });

    await expect(run.httpCheck).resolves.toEqual({
      outcome: 'ok',
      statusCode: 200,
      redirectLocation: null,
      timings: { totalMs: 92, dnsMs: null, tcpMs: 1, tlsMs: 7, firstByteMs: 84, downloadMs: 0 },
      protocol: 'HTTP/1.1',
    });
    expect(run.httpCheckWarnings).toEqual([]);
  });

  it('shows a redirect without following it, over plain HTTP', async () => {
    const { traceSource, httpRequests } = source(HTTP_REDIRECT.exchanges);
    const run = start(traceSource, { destination: '140.82.112.3', hostname: 'github.com', scheme: 'http' });

    await expect(run.httpCheck).resolves.toEqual({
      outcome: 'ok',
      statusCode: 301,
      redirectLocation: 'https://github.com/',
      timings: { totalMs: 3, dnsMs: null, tcpMs: 1, tlsMs: null, firstByteMs: 2, downloadMs: 0 },
      protocol: 'HTTP/1.1',
    });
    expect(run.httpCheckWarnings).toEqual([]);
    expect(httpRequests.filter((request) => request.method === 'POST').map((request) => request.body)).toEqual([
      expect.objectContaining({ target: '140.82.112.3', measurementOptions: { protocol: 'HTTP', request: { method: 'HEAD', path: '/', host: 'github.com' } } }),
    ]);
  });

  it('sends no Host override for an IP-literal Target, which Globalping accepts only as a domain name', async () => {
    const { traceSource, httpRequests } = source(HTTP_CHECK.exchanges);
    const run = start(traceSource, { hostname: '1.1.1.1' });
    await run.httpCheck;

    expect(httpRequests[0]?.body).toMatchObject({ target: '1.1.1.1', measurementOptions: { request: { method: 'HEAD', path: '/' } } });
    expect(JSON.stringify(httpRequests[0]?.body)).not.toContain('host');
  });

  it('polls the http measurement with its ETag until it finishes', async () => {
    const finished = httpPoll(HTTP_CHECK.exchanges);
    const inProgress = rewrittenHttpPoll(finished, 'in-progress', { status: 'in-progress', rawHeaders: '', rawBody: '', rawOutput: '' });
    const exchanges = replacing(HTTP_CHECK.exchanges, (exchange) => exchange === finished, inProgress, {
      ...finished,
      request: { ...finished.request, ifNoneMatch: inProgress.response.etag },
    });
    const { traceSource, httpRequests } = source(exchanges);
    const run = start(traceSource, { path: '/help/?lang=en' });

    await expect(run.httpCheck).resolves.toMatchObject({ outcome: 'ok', statusCode: 200 });
    expect(httpRequests.filter((request) => request.method === 'GET').map((request) => request.ifNoneMatch)).toEqual([
      null,
      finished.response.etag,
    ]);
  });

  it('is failed, with no status code, when the Probe got no response', async () => {
    // As Globalping reported a port that never answered: the shape of a recorded failed result.
    const failed = rewrittenHttpPoll(httpPoll(HTTP_CHECK.exchanges), 'finished', {
      status: 'failed',
      failureSource: 'target',
      resolvedAddress: '1.1.1.1',
      headers: {},
      rawHeaders: null,
      rawBody: null,
      rawOutput: 'Request timed out while establishing the TCP connection.',
      truncated: false,
      statusCode: null,
      statusCodeName: null,
      timings: { total: 15000, dns: null, tcp: null, tls: null, firstByte: null, download: null },
      tls: null,
    });
    const exchanges = replacing(HTTP_CHECK.exchanges, (exchange) => exchange === httpPoll(HTTP_CHECK.exchanges), failed);
    const run = start(source(exchanges).traceSource, { path: '/help/?lang=en' });

    await expect(run.httpCheck).resolves.toEqual({
      outcome: 'failed',
      statusCode: null,
      redirectLocation: null,
      timings: { totalMs: 15000, dnsMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null },
      protocol: null,
    });
    expect(run.httpCheckWarnings).toEqual([]);
  });

  it('lets the Probe resolve the hostname, with HOST_OVERRIDE_UNSUPPORTED, when Globalping refuses the Host override', async () => {
    const refused = HOST_OVERRIDE_REJECTED.exchanges.find((exchange) => exchange.response.status === 400);
    if (!refused || !recordedHttpPost) throw new Error('short recording');
    const exchanges = replacing(HTTP_CHECK.exchanges, isHttpPost, refused, recordedHttpPost);
    const { traceSource, httpRequests } = source(exchanges);
    const run = start(traceSource, { path: '/help/?lang=en' });

    const check = await run.httpCheck;
    const posted = httpRequests.filter((request) => request.method === 'POST').map((request) => request.body);
    expect(posted[0]).toMatchObject({ target: '1.1.1.1', measurementOptions: { request: { host: 'one.one.one.one' } } });
    expect(posted[1]).toMatchObject({
      target: 'one.one.one.one',
      measurementOptions: { protocol: 'HTTPS', request: { method: 'HEAD', path: '/help/', query: 'lang=en' } },
    });
    expect(JSON.stringify(posted[1])).not.toContain('"host"');
    expect(check).toMatchObject({ outcome: 'ok', statusCode: 200 });
    expect(run.httpCheckWarnings).toEqual([
      {
        code: 'HOST_OVERRIDE_UNSUPPORTED',
        message:
          'The HTTP Check could not send one.one.one.one as the Host to 1.1.1.1, so the Probe resolved one.one.one.one itself and may have checked a different IP.',
      },
    ]);
  });

  it('does not fall back when Globalping refuses the request for another reason', async () => {
    const refused = HOST_OVERRIDE_REJECTED.exchanges.filter((exchange) => exchange.response.status === 400).at(-1);
    if (!refused) throw new Error('short recording');
    const { traceSource, httpRequests } = source(replacing(HTTP_CHECK.exchanges, isHttpPost, refused));
    const run = start(traceSource);

    await expect(run.httpCheck).rejects.toThrow(/400 validation_error/);
    expect(httpRequests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });

  it('rejects when Globalping refuses the http measurement, while the Route goes on', async () => {
    const quota: GlobalpingExchange = {
      request: { method: 'POST', path: '/measurements', body: { type: 'http' } },
      response: { status: 429, etag: null, body: { error: { type: 'rate_limit_exceeded', message: 'API rate limit exceeded.' } } },
    };
    const run = start(source(replacing(REACHABLE.exchanges, () => true, REACHABLE.exchanges[0] ?? quota, quota)).traceSource);

    await expect(run.httpCheck).rejects.toThrow(/429 rate_limit_exceeded/);
    await expect(collect(run.hops)).resolves.toHaveLength(6);
  });

  it('runs no http measurement when the mtr could not be created', async () => {
    const { traceSource, httpRequests } = source([]);
    const run = start(traceSource);

    await expect(run.httpCheck).rejects.toThrow(TraceSourceUnavailable);
    expect(httpRequests).toEqual([]);
  });

  it('stops polling as soon as its own signal aborts, while the Route goes on', async () => {
    const finished = httpPoll(HTTP_CHECK.exchanges);
    const inProgress = rewrittenHttpPoll(finished, 'in-progress', { status: 'in-progress', rawHeaders: '', rawBody: '', rawOutput: '' });
    const checkController = new AbortController();
    const { traceSource, httpRequests } = source(replacing(HTTP_CHECK.exchanges, (exchange) => exchange === finished, inProgress), {
      wait: async (_ms, signal) => {
        if (signal === checkController.signal) checkController.abort(new Error('HTTP Check timed out'));
        signal.throwIfAborted();
      },
    });
    const run = start(traceSource, { path: '/help/?lang=en', httpCheckSignal: checkController.signal });

    await expect(run.httpCheck).rejects.toThrow('HTTP Check timed out');
    expect(httpRequests.filter((request) => request.method === 'GET')).toHaveLength(1);
    await expect(collect(run.hops)).resolves.toHaveLength(6);
  });
});

describe('GlobalpingTraceSource: the Delegation Path (#93)', () => {
  const recordedDnsPoll = finishedMeasurement(DELEGATION_PATH.exchanges);
  const dnsId = z.object({ id: z.string() }).parse(recordedDnsPoll.response.body).id;
  /** The dns measurement's creation, built: the recording kept only its finished poll. */
  const dnsCreated = (body: unknown = { id: dnsId, probesCount: 1 }, status = 202): GlobalpingExchange => ({
    request: { method: 'POST', path: '/measurements', body: { type: 'dns' } },
    response: { status, etag: null, body },
  });
  /** The HTTP Check recording with a dns measurement beside it. */
  const withDns = (...dns: GlobalpingExchange[]) => [...HTTP_CHECK.exchanges, ...dns];
  const example = { hostname: 'example.com', delegationHostname: 'example.com', path: '/help/?lang=en' };
  const DnsPollBody = z
    .object({
      results: z
        .array(
          z
            .object({
              result: z
                .object({
                  rawOutput: z.string(),
                  hops: z.array(z.object({ answers: z.array(z.object({ name: z.string(), type: z.string() }).loose()) }).loose()),
                })
                .loose(),
            })
            .loose(),
        )
        .length(1),
    })
    .loose();
  type DnsPollResult = z.infer<typeof DnsPollBody>['results'][number]['result'];
  /** The recorded dns poll with its one result rewritten by `change`, and the measurement's status set to `status`. */
  function rewrittenDnsPoll(change: (result: DnsPollResult) => Record<string, unknown>, status = 'finished'): GlobalpingExchange {
    const body = DnsPollBody.parse(recordedDnsPoll.response.body);
    const [first] = body.results;
    if (!first) throw new Error('no result');
    const results = [{ ...first, result: change(first.result) }];
    return { ...recordedDnsPoll, response: { ...recordedDnsPoll.response, body: { ...body, status, results } } };
  }
  const pathFrom = (...dns: GlobalpingExchange[]) => start(source(withDns(...dns)).traceSource, example).delegationPath;


  it("creates a dns measurement with trace on the mtr measurement's Probe and reads the Delegation Path from it", async () => {
    const { traceSource, dnsRequests } = source(withDns(dnsCreated(), recordedDnsPoll));
    const run = start(traceSource, example);

    await expect(run.delegationPath).resolves.toEqual({
      referrals: [
        { zone: '.', server: 'l.root-servers.net', ip: '199.7.83.42', timeMs: 0 },
        { zone: 'com.', server: 'd.gtld-servers.net', ip: '192.31.80.30', timeMs: 11 },
      ],
      answer: { zone: 'example.com.', server: 'elliott.ns.cloudflare.com', ip: '162.159.44.228', timeMs: 3, alias: null },
    });
    const mtrId = z.object({ id: z.string() }).parse(HTTP_CHECK.exchanges[0]?.response.body).id;
    expect(dnsRequests[0]).toEqual({
      method: 'POST',
      path: '/measurements',
      body: { type: 'dns', target: 'example.com', locations: mtrId, measurementOptions: { trace: true, query: { type: 'A' } } },
      authorization: null,
    });
    expect(dnsRequests[1]).toEqual({ method: 'GET', path: `/measurements/${dnsId}`, ifNoneMatch: null, authorization: null });
  });

  /** Expects `path` to reject as unusable for `reason`, with no server asked named (security.md §9). */
  async function expectUnusable(path: Promise<unknown>, reason: string) {
    const error: unknown = await path.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnusableDelegationPath);
    expect(error).toMatchObject({ reason });
    expect(String(error)).not.toMatch(/servers\.net|cloudflare|\d+\.\d+\.\d+\.\d+/);
  }

  it.each(['failed', 'offline'])('has no Delegation Path, as not-finished, when the dns measurement ended as %s', async (status) => {
    const poll = rewrittenDnsPoll((result) => ({ ...result, status }));

    await expectUnusable(pathFrom(dnsCreated(), poll), 'not-finished');
  });

  it('has no Delegation Path, as too-few-replies, when the trace stopped before a Referral and an Answer', async () => {
    const poll = rewrittenDnsPoll((result) => ({ ...result, hops: result.hops.slice(0, 2) }));

    await expectUnusable(pathFrom(dnsCreated(), poll), 'too-few-replies');
  });

  it('has no Delegation Path, as too-few-replies, when the trace has no reply at all', async () => {
    const poll = rewrittenDnsPoll((result) => ({ ...result, hops: [] }));

    await expectUnusable(pathFrom(dnsCreated(), poll), 'too-few-replies');
  });

  it('has no Delegation Path, as no-zone, when a reply names no NS zone for the next one', async () => {
    const poll = rewrittenDnsPoll((result) => ({
      ...result,
      hops: result.hops.map((hop, i) => (i === 1 ? { ...hop, answers: hop.answers.filter((answer) => answer.type !== 'NS') } : hop)),
    }));

    await expectUnusable(pathFrom(dnsCreated(), poll), 'no-zone');
  });

  it('has no Delegation Path, as no-answer, when the last reply does not answer for the hostname', async () => {
    const run = start(source(withDns(dnsCreated(), recordedDnsPoll)).traceSource, { ...example, delegationHostname: 'www.example.com' });

    await expectUnusable(run.delegationPath, 'no-answer');
  });

  it("names the alias when the Answer is a CNAME, without following it", async () => {
    const poll = rewrittenDnsPoll((result) => ({
      ...result,
      hops: result.hops.map((hop, i, hops) =>
        i === hops.length - 1
          ? { ...hop, answers: [{ name: 'example.com.', type: 'CNAME', ttl: 300, class: 'IN', value: 'example.com.cdn.cloudflare.net.' }] }
          : hop,
      ),
    }));

    await expect(pathFrom(dnsCreated(), poll)).resolves.toMatchObject({
      answer: { zone: 'example.com.', server: 'elliott.ns.cloudflare.com', alias: 'example.com.cdn.cloudflare.net' },
    });
  });

  it("leaves a server's address out when dig's output does not show it", async () => {
    const poll = rewrittenDnsPoll((result) => ({ ...result, rawOutput: result.rawOutput.replace(/^;; Received .*\(d\.gtld-servers\.net\).*$/m, '') }));

    await expect(pathFrom(dnsCreated(), poll)).resolves.toMatchObject({
      referrals: [{ server: 'l.root-servers.net', ip: '199.7.83.42' }, { server: 'd.gtld-servers.net', ip: null }],
      answer: { server: 'elliott.ns.cloudflare.com', ip: '162.159.44.228' },
    });
  });

  it("measures the Delegation Path on the fallback Probe when the Viewer country has none", async () => {
    const { traceSource, dnsRequests } = source([...NO_PROBE_IN_COUNTRY.exchanges, dnsCreated(), recordedDnsPoll]);
    const run = start(traceSource, { ...example, viewerCountry: CountryCode.parse('AQ') });
    run.httpCheck.catch(() => {}); // The recording has no http measurement; only the dns one is under test.

    await expect(run.delegationPath).resolves.not.toBeNull();
    const fallbackMtrId = z.object({ id: z.string() }).parse(NO_PROBE_IN_COUNTRY.exchanges[1]?.response.body).id;
    expect(dnsRequests[0]?.body).toMatchObject({ type: 'dns', locations: fallbackMtrId });
  });

  it("finds a server's address when dig writes its name with a trailing dot or in another case", async () => {
    const poll = rewrittenDnsPoll((result) => ({ ...result, rawOutput: result.rawOutput.replace('(d.gtld-servers.net)', '(D.GTLD-Servers.NET.)') }));

    await expect(pathFrom(dnsCreated(), poll)).resolves.toMatchObject({
      referrals: [{ server: 'l.root-servers.net' }, { server: 'd.gtld-servers.net', ip: '192.31.80.30' }],
    });
  });

  it('is unavailable, without naming a server asked, when Globalping refuses the dns measurement; the Route and HTTP Check go on', async () => {
    const quota = { error: { type: 'rate_limit_exceeded', message: 'API rate limit exceeded.' } };
    const run = start(source(withDns(dnsCreated(quota, 429))).traceSource, example);

    const error: unknown = await run.delegationPath.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TraceSourceUnavailable);
    expect(String(error)).toMatch(/429 rate_limit_exceeded/);
    expect(String(error)).not.toMatch(/servers\.net|cloudflare/);
    await expect(run.httpCheck).resolves.toMatchObject({ outcome: 'ok' });
    await expect(collect(run.hops)).resolves.not.toHaveLength(0);
  });

  it('is unavailable, without naming a server asked, when the dns result is not the expected shape', async () => {
    const poll = rewrittenDnsPoll((result) => ({ ...result, hops: [{ resolver: 'l.root-servers.net' }] }));

    const error: unknown = await pathFrom(dnsCreated(), poll).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TraceSourceUnavailable);
    expect(String(error)).not.toMatch(/servers\.net/);
    expect(String(error instanceof Error ? error.cause : null)).not.toMatch(/servers\.net/);
  });

  it('stops polling as soon as the Delegation Path signal aborts', async () => {
    const inProgress = rewrittenDnsPoll((result) => ({ ...result, status: 'in-progress' }), 'in-progress');
    const pathController = new AbortController();
    const { traceSource, dnsRequests } = source(withDns(dnsCreated(), inProgress), {
      wait: async (_ms, signal) => {
        if (signal === pathController.signal) pathController.abort(new Error('Delegation Path timed out'));
        signal.throwIfAborted();
      },
    });
    const run = start(traceSource, { ...example, delegationPathSignal: pathController.signal });

    await expect(run.delegationPath).rejects.toThrow('Delegation Path timed out');
    expect(dnsRequests.filter((request) => request.method === 'GET')).toHaveLength(1);
  });

  it('is not stopped by the HTTP Check signal (#100)', async () => {
    const checkController = new AbortController();
    checkController.abort(new Error('HTTP Check timed out'));
    const run = start(source(withDns(dnsCreated(), recordedDnsPoll)).traceSource, { ...example, httpCheckSignal: checkController.signal });
    run.httpCheck.catch(() => {}); // Stopped before it began; only the dns measurement is under test.

    await expect(run.delegationPath).resolves.not.toBeNull();
  });

  it('measures no Delegation Path for an IP-literal Target', async () => {
    const { traceSource, dnsRequests } = source(withDns(dnsCreated(), recordedDnsPoll));
    const run = start(traceSource, { path: '/help/?lang=en', delegationHostname: null });

    await expect(run.delegationPath).resolves.toBeNull();
    await run.httpCheck;
    expect(dnsRequests).toEqual([]);
  });
});
