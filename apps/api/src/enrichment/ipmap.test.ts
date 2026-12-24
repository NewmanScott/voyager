import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FAKE_IPMAP_API_URL, loadIpmapRecording, recordedIpmapFetch } from './fake-ipmap.js';
import { createIpmap, type IpmapLookup } from './ipmap.js';

const SPIKE = await loadIpmapRecording('spike-hops');
const LOS_ANGELES_HOP = '62.115.162.226';
const CHICAGO_HOP = '141.101.73.111';
const ANYCAST_DESTINATION = '104.20.23.154';
const UNKNOWN = '172.66.147.243';

/** A fetch that answers from the spike's recorded response, and the URLs it was asked for. */
function recorded() {
  const urls: URL[] = [];
  const answer = recordedIpmapFetch(SPIKE);
  const fetch: typeof globalThis.fetch = (input, init) => {
    urls.push(new URL(input instanceof Request ? input.url : input.toString()));
    return answer(input, init);
  };
  return { fetch, urls };
}

function ipmapWith(fetch: typeof globalThis.fetch, { cacheSize = 100, timeoutMs = 2000, retryDelayMs = 0 } = {}) {
  return createIpmap({ fetch, apiUrl: FAKE_IPMAP_API_URL, timeoutMs, retryDelayMs, cacheSize });
}

function answers(lookup: IpmapLookup) {
  if (!lookup.ok) throw new Error('expected IPmap to answer');
  return lookup.answers;
}

const signal = new AbortController().signal;

/** A fetch that never answers, and fails as `fetch` does once its signal aborts. */
const hanging = (_input?: unknown, init?: RequestInit): Promise<Response> =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
  });

describe('the IPmap client: reading an answer', () => {
  it("places a Hop where IPmap's latency engine locates it, with the latency radius as its accuracy", async () => {
    const lookup = await ipmapWith(recorded().fetch).locate([LOS_ANGELES_HOP, CHICAGO_HOP], signal);
    expect(answers(lookup).get(LOS_ANGELES_HOP)).toEqual({
      kind: 'located',
      location: { city: 'Los Angeles', country: 'US', point: { lat: 34.05223, lng: -118.24368 }, accuracyRadiusKm: 9.993 },
    });
    expect(answers(lookup).get(CHICAGO_HOP)).toMatchObject({ kind: 'located', location: { city: 'Chicago', accuracyRadiusKm: 23.684 } });
  });

  it('reports an address anycast when the latency engine finds it so, whatever city IPmap guesses', async () => {
    const lookup = await ipmapWith(recorded().fetch).locate([ANYCAST_DESTINATION], signal);
    expect(answers(lookup).get(ANYCAST_DESTINATION)).toEqual({ kind: 'anycast' });
  });

  it('has nothing for an address IPmap has no location for', async () => {
    const lookup = await ipmapWith(recorded().fetch).locate([UNKNOWN], signal);
    expect(answers(lookup).get(UNKNOWN)).toEqual({ kind: 'none' });
  });

  it('ignores a location with no latency evidence, such as a guess from a hostname alone', async () => {
    const body = structuredClone(SPIKE.response.body);
    const location = z.object({ contributions: z.record(z.string(), z.unknown()) }).loose().parse(body.data[LOS_ANGELES_HOP]);
    delete location.contributions['latency'];
    body.data[LOS_ANGELES_HOP] = location;
    const fetch = recordedIpmapFetch({ ...SPIKE, response: { status: 200, body } });
    const lookup = await ipmapWith(fetch).locate([LOS_ANGELES_HOP], signal);
    expect(answers(lookup).get(LOS_ANGELES_HOP)).toEqual({ kind: 'none' });
  });
});

describe('the IPmap client: requests', () => {
  it('asks once per Trace, for every address in one batch, naming Voyager as the client', async () => {
    const { fetch, urls } = recorded();
    await ipmapWith(fetch).locate([LOS_ANGELES_HOP, CHICAGO_HOP, LOS_ANGELES_HOP], signal);
    expect(urls).toHaveLength(1);
    expect(urls[0]?.href.startsWith(`${FAKE_IPMAP_API_URL}/locate/all?`)).toBe(true);
    expect(urls[0]?.searchParams.get('resources')).toBe(`${LOS_ANGELES_HOP},${CHICAGO_HOP}`);
    expect(urls[0]?.searchParams.get('client')).toBe('voyager');
  });

  it('makes no request for no addresses', async () => {
    const { fetch, urls } = recorded();
    expect(answers(await ipmapWith(fetch).locate([], signal)).size).toBe(0);
    expect(urls).toHaveLength(0);
  });

  it('remembers answers, so a known address is not asked for again', async () => {
    const { fetch, urls } = recorded();
    const ipmap = ipmapWith(fetch);
    await ipmap.locate([LOS_ANGELES_HOP, UNKNOWN], signal);
    const again = await ipmap.locate([LOS_ANGELES_HOP, UNKNOWN, CHICAGO_HOP], signal);
    expect(urls.map((url) => url.searchParams.get('resources'))).toEqual([`${LOS_ANGELES_HOP},${UNKNOWN}`, CHICAGO_HOP]);
    expect(answers(again).get(LOS_ANGELES_HOP)).toMatchObject({ kind: 'located' });
    expect(answers(again).get(UNKNOWN)).toEqual({ kind: 'none' });
  });

  it('forgets the least recently used answer once it holds as many as it may', async () => {
    const { fetch, urls } = recorded();
    const ipmap = ipmapWith(fetch, { cacheSize: 2 });
    await ipmap.locate([LOS_ANGELES_HOP, CHICAGO_HOP], signal);
    await ipmap.locate([LOS_ANGELES_HOP], signal); // Los Angeles is now the most recently used.
    await ipmap.locate([UNKNOWN], signal); // Full: Chicago is forgotten.
    await ipmap.locate([LOS_ANGELES_HOP, CHICAGO_HOP], signal);
    expect(urls.map((url) => url.searchParams.get('resources'))).toEqual([`${LOS_ANGELES_HOP},${CHICAGO_HOP}`, UNKNOWN, CHICAGO_HOP]);
  });
});

describe('the IPmap client: when IPmap is unavailable', () => {
  it('is unavailable when IPmap answers with an error status twice, and remembers nothing', async () => {
    const { fetch, urls } = recorded();
    let calls = 0;
    const failingTwice: typeof globalThis.fetch = (input, init) =>
      calls++ < 2 ? Promise.resolve(new Response('busy', { status: 500 + calls })) : fetch(input, init);
    const ipmap = ipmapWith(failingTwice);
    const lookup = await ipmap.locate([LOS_ANGELES_HOP], signal);
    expect(lookup).toEqual({ ok: false, error: new Error('IPmap answered 502'), attempts: 2, retriedAfter: new Error('IPmap answered 501') });
    expect(calls).toBe(2);
    expect(answers(await ipmap.locate([LOS_ANGELES_HOP], signal)).get(LOS_ANGELES_HOP)).toMatchObject({ kind: 'located' });
    expect(urls).toHaveLength(1);
  });

  it('is unavailable when the request fails', async () => {
    const lookup = await ipmapWith(() => Promise.reject(new TypeError('fetch failed'))).locate([LOS_ANGELES_HOP], signal);
    expect(lookup.ok).toBe(false);
  });

  it('is unavailable when the answer is not in the shape IPmap sends', async () => {
    const fetch = () => Promise.resolve(Response.json({ results: [] }));
    expect((await ipmapWith(fetch).locate([LOS_ANGELES_HOP], signal)).ok).toBe(false);
  });

  it('gives up after its timeout', async () => {
    const started = performance.now();
    const lookup = await ipmapWith(hanging, { timeoutMs: 20 }).locate([LOS_ANGELES_HOP], signal);
    expect(lookup.ok).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("stops when the Trace's signal aborts", async () => {
    const trace = new AbortController();
    const pending = ipmapWith(hanging).locate([LOS_ANGELES_HOP], trace.signal);
    trace.abort();
    expect((await pending).ok).toBe(false);
  });
});

describe('the IPmap client: retrying once after a failure that looks transient (#104)', () => {
  /** A fetch that gives each of `first` in turn, then answers from the spike's recording; and how often it was called. */
  function failingFirst(...first: ((input: unknown, init?: RequestInit) => Promise<Response>)[]) {
    const answer = recordedIpmapFetch(SPIKE);
    let calls = 0;
    const fetch: typeof globalThis.fetch = (input, init) => first[calls++]?.(input, init) ?? answer(input, init);
    return { fetch, calls: () => calls };
  }
  const status = (code: number) => () => Promise.resolve(new Response('busy', { status: code }));

  it('asks again after IPmap answers 5xx, and gives the second answer', async () => {
    const { fetch, calls } = failingFirst(status(502));
    const lookup = await ipmapWith(fetch).locate([LOS_ANGELES_HOP], signal);
    expect(answers(lookup).get(LOS_ANGELES_HOP)).toMatchObject({ kind: 'located', location: { city: 'Los Angeles' } });
    expect(calls()).toBe(2);
  });

  it('still never throws when the connection drops while a 5xx is arriving', async () => {
    const dropped = () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('terminated'));
            },
          }),
          { status: 503 },
        ),
      );
    const { fetch, calls } = failingFirst(dropped, dropped);
    const lookup = await ipmapWith(fetch).locate([LOS_ANGELES_HOP], signal);
    expect(lookup).toMatchObject({ ok: false, error: new Error('IPmap answered 503'), attempts: 2 });
    expect(calls()).toBe(2);
  });

  it('says how many attempts it took, and why the first one failed', async () => {
    const { fetch } = failingFirst(status(502));
    const ipmap = ipmapWith(fetch);
    expect(await ipmap.locate([LOS_ANGELES_HOP], signal)).toMatchObject({ ok: true, attempts: 2, retriedAfter: new Error('IPmap answered 502') });
    expect(await ipmap.locate([LOS_ANGELES_HOP, CHICAGO_HOP], signal)).toMatchObject({ ok: true, attempts: 1 });
    expect(await ipmap.locate([LOS_ANGELES_HOP], signal)).toMatchObject({ ok: true, attempts: 0 });
  });

  it('asks again after the first attempt runs past its time limit', async () => {
    const { fetch, calls } = failingFirst(hanging);
    const lookup = await ipmapWith(fetch, { timeoutMs: 20 }).locate([LOS_ANGELES_HOP], signal);
    expect(answers(lookup).get(LOS_ANGELES_HOP)).toMatchObject({ kind: 'located' });
    expect(calls()).toBe(2);
  });

  it('asks again after a network error', async () => {
    const { fetch, calls } = failingFirst(() => Promise.reject(new TypeError('fetch failed')));
    expect((await ipmapWith(fetch).locate([LOS_ANGELES_HOP], signal)).ok).toBe(true);
    expect(calls()).toBe(2);
  });

  it.each([
    ['429, asking it to slow down', status(429)],
    ['another 4xx', status(400)],
    ['a 200 whose body is not in the shape IPmap sends', () => Promise.resolve(Response.json({ results: [] }))],
  ])('does not ask again after %s', async (_, first) => {
    const { fetch, calls } = failingFirst(first);
    expect((await ipmapWith(fetch).locate([LOS_ANGELES_HOP], signal)).ok).toBe(false);
    expect(calls()).toBe(1);
  });

  it("does not ask again once the Trace's signal aborts during the first attempt", async () => {
    const trace = new AbortController();
    const { fetch, calls } = failingFirst(hanging);
    const pending = ipmapWith(fetch).locate([LOS_ANGELES_HOP], trace.signal);
    trace.abort();
    expect((await pending).ok).toBe(false);
    expect(calls()).toBe(1);
  });

  it("stops pausing, and does not ask again, once the Trace's signal aborts during the pause", async () => {
    const trace = new AbortController();
    const { fetch, calls } = failingFirst(() => {
      setTimeout(() => {
        trace.abort();
      }, 10);
      return status(503)();
    });
    const started = performance.now();
    const lookup = await ipmapWith(fetch, { retryDelayMs: 60_000 }).locate([LOS_ANGELES_HOP], trace.signal);
    expect(lookup).toEqual({ ok: false, error: new Error('IPmap answered 503'), attempts: 1 });
    expect(calls()).toBe(1);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
