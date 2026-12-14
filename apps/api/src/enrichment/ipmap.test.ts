import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FAKE_IPMAP_API_URL, loadIpmapRecording, recordedIpmapFetch } from './fake-ipmap.js';
import { createIpmap, type IpmapLookup } from './ipmap.js';

const SPIKE = await loadIpmapRecording('spike-routers');
const LOS_ANGELES_ROUTER = '62.115.162.226';
const CHICAGO_ROUTER = '141.101.73.111';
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

function ipmapWith(fetch: typeof globalThis.fetch, cacheSize = 100, timeoutMs = 2000) {
  return createIpmap({ fetch, apiUrl: FAKE_IPMAP_API_URL, timeoutMs, cacheSize });
}

function answers(lookup: IpmapLookup) {
  if (!lookup.ok) throw new Error('expected IPmap to answer');
  return lookup.answers;
}

const signal = new AbortController().signal;

describe('the IPmap client: reading an answer', () => {
  it("places a router where IPmap's latency engine locates it, with the latency radius as its accuracy", async () => {
    const lookup = await ipmapWith(recorded().fetch).locate([LOS_ANGELES_ROUTER, CHICAGO_ROUTER], signal);
    expect(answers(lookup).get(LOS_ANGELES_ROUTER)).toEqual({
      kind: 'located',
      location: { city: 'Los Angeles', country: 'US', point: { lat: 34.05223, lng: -118.24368 }, accuracyRadiusKm: 9.993 },
    });
    expect(answers(lookup).get(CHICAGO_ROUTER)).toMatchObject({ kind: 'located', location: { city: 'Chicago', accuracyRadiusKm: 23.684 } });
  });

  it('reports an address anycast when the latency engine finds it so, whatever city IPmap guesses', async () => {
    const lookup = await ipmapWith(recorded().fetch).locate([ANYCAST_DESTINATION], signal);
    expect(answers(lookup).get(ANYCAST_DESTINATION)).toEqual({ kind: 'anycast' });
  });

  it('has nothing for an address IPmap has no location for', async () => {
    const lookup = await ipmapWith(recorded().fetch).locate([UNKNOWN], signal);
    expect(answers(lookup).get(UNKNOWN)).toEqual({ kind: 'none' });
  });

  it('ignores a location with no latency evidence, such as a guess from the router name alone', async () => {
    const body = structuredClone(SPIKE.response.body);
    const location = z.object({ contributions: z.record(z.string(), z.unknown()) }).loose().parse(body.data[LOS_ANGELES_ROUTER]);
    delete location.contributions['latency'];
    body.data[LOS_ANGELES_ROUTER] = location;
    const fetch = recordedIpmapFetch({ ...SPIKE, response: { status: 200, body } });
    const lookup = await ipmapWith(fetch).locate([LOS_ANGELES_ROUTER], signal);
    expect(answers(lookup).get(LOS_ANGELES_ROUTER)).toEqual({ kind: 'none' });
  });
});

describe('the IPmap client: requests', () => {
  it('asks once per Trace, for every address in one batch, naming Voyager as the client', async () => {
    const { fetch, urls } = recorded();
    await ipmapWith(fetch).locate([LOS_ANGELES_ROUTER, CHICAGO_ROUTER, LOS_ANGELES_ROUTER], signal);
    expect(urls).toHaveLength(1);
    expect(urls[0]?.href.startsWith(`${FAKE_IPMAP_API_URL}/locate/all?`)).toBe(true);
    expect(urls[0]?.searchParams.get('resources')).toBe(`${LOS_ANGELES_ROUTER},${CHICAGO_ROUTER}`);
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
    await ipmap.locate([LOS_ANGELES_ROUTER, UNKNOWN], signal);
    const again = await ipmap.locate([LOS_ANGELES_ROUTER, UNKNOWN, CHICAGO_ROUTER], signal);
    expect(urls.map((url) => url.searchParams.get('resources'))).toEqual([`${LOS_ANGELES_ROUTER},${UNKNOWN}`, CHICAGO_ROUTER]);
    expect(answers(again).get(LOS_ANGELES_ROUTER)).toMatchObject({ kind: 'located' });
    expect(answers(again).get(UNKNOWN)).toEqual({ kind: 'none' });
  });

  it('forgets the least recently used answer once it holds as many as it may', async () => {
    const { fetch, urls } = recorded();
    const ipmap = ipmapWith(fetch, 2);
    await ipmap.locate([LOS_ANGELES_ROUTER, CHICAGO_ROUTER], signal);
    await ipmap.locate([LOS_ANGELES_ROUTER], signal); // Los Angeles is now the most recently used.
    await ipmap.locate([UNKNOWN], signal); // Full: Chicago is forgotten.
    await ipmap.locate([LOS_ANGELES_ROUTER, CHICAGO_ROUTER], signal);
    expect(urls.map((url) => url.searchParams.get('resources'))).toEqual([`${LOS_ANGELES_ROUTER},${CHICAGO_ROUTER}`, UNKNOWN, CHICAGO_ROUTER]);
  });
});

describe('the IPmap client: when IPmap is unavailable', () => {
  /** A fetch that never answers, and fails as `fetch` does once its signal aborts. */
  const hanging: typeof globalThis.fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    });

  it('is unavailable when IPmap answers with an error status, and remembers nothing', async () => {
    const { fetch, urls } = recorded();
    let calls = 0;
    const failingOnce: typeof globalThis.fetch = (input, init) =>
      calls++ === 0 ? Promise.resolve(new Response('busy', { status: 503 })) : fetch(input, init);
    const ipmap = ipmapWith(failingOnce);
    expect((await ipmap.locate([LOS_ANGELES_ROUTER], signal)).ok).toBe(false);
    expect(answers(await ipmap.locate([LOS_ANGELES_ROUTER], signal)).get(LOS_ANGELES_ROUTER)).toMatchObject({ kind: 'located' });
    expect(urls).toHaveLength(1);
  });

  it('is unavailable when the request fails', async () => {
    const lookup = await ipmapWith(() => Promise.reject(new TypeError('fetch failed'))).locate([LOS_ANGELES_ROUTER], signal);
    expect(lookup.ok).toBe(false);
  });

  it('is unavailable when the answer is not in the shape IPmap sends', async () => {
    const fetch = () => Promise.resolve(Response.json({ results: [] }));
    expect((await ipmapWith(fetch).locate([LOS_ANGELES_ROUTER], signal)).ok).toBe(false);
  });

  it('gives up after its timeout', async () => {
    const started = performance.now();
    const lookup = await ipmapWith(hanging, 100, 20).locate([LOS_ANGELES_ROUTER], signal);
    expect(lookup.ok).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("stops when the Trace's signal aborts", async () => {
    const trace = new AbortController();
    const pending = ipmapWith(hanging).locate([LOS_ANGELES_ROUTER], trace.signal);
    trace.abort();
    expect((await pending).ok).toBe(false);
  });
});
