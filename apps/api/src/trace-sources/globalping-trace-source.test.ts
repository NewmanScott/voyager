import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RawHop } from '@voyager/contracts';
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
import { TraceSourceUnavailable, type TraceRun } from './trace-source.js';

const REACHABLE = await loadGlobalpingExchanges('reachable');
const VIEWER_COUNTRY = await loadGlobalpingExchanges('viewer-country');
const NO_PROBE_IN_COUNTRY = await loadGlobalpingExchanges('no-probe-in-country');
const NOT_REACHED = await loadGlobalpingExchanges('not-reached');
const BEHIND_CDN = await loadGlobalpingExchanges('behind-cdn');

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
  return { traceSource, requests: fake.requests, waits };
}

function start(
  traceSource: GlobalpingTraceSource,
  { destination = '1.1.1.1', viewerCountry = null as string | null, signal = new AbortController().signal } = {},
): TraceRun {
  return traceSource.start({
    destinationIp: allowed(destination),
    hostname: 'one.one.one.one',
    scheme: 'https',
    path: '/',
    viewerCountry,
    signal,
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
    const run = start(traceSource, { viewerCountry: 'DE' });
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
    const run = start(traceSource, { viewerCountry: 'AQ' });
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
        message: 'No Probe was found in AQ, so the Route was measured from the default location (Virginia+US).',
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

  it('treats a Viewer country that is not an ISO 3166-1 alpha-2 code as unknown', async () => {
    const { traceSource, requests } = source(REACHABLE.exchanges);
    const run = start(traceSource, { viewerCountry: 'Germany' });
    await collect(run.hops);

    expect(requests[0]?.body).toMatchObject({ locations: [{ magic: 'Virginia+US' }] });
  });

  it('is unavailable when no Probe is available at DEFAULT_PROBE_LOCATION either', async () => {
    const noProbes = NO_PROBE_IN_COUNTRY.exchanges.slice(0, 1);
    const { traceSource } = source(noProbes);
    const run = start(traceSource, { viewerCountry: 'AQ' });

    await expect(run.origin).rejects.toThrow(TraceSourceUnavailable);
    await expect(collect(run.hops)).rejects.toThrow(/no Probe available at Virginia\+US/);
  });
});

describe('GlobalpingTraceSource: talking to Globalping', () => {
  it('sends GLOBALPING_TOKEN as a bearer token on every request when one is set', async () => {
    const { traceSource, requests } = source(REACHABLE.exchanges, { token: 'test-token' });
    await collect(start(traceSource).hops);

    expect(requests.map((request) => request.authorization)).toEqual(requests.map(() => 'Bearer test-token'));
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

describe('GlobalpingTraceSource: the HTTP Check', () => {
  it('runs no HTTP Check until #20', async () => {
    const run = start(source(REACHABLE.exchanges).traceSource);
    await collect(run.hops);

    await expect(run.httpCheck).resolves.toBeNull();
  });
});
