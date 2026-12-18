import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { GLOBALPING_EXCHANGES_DIR } from '@voyager/contracts/recordings';

/** One request to the Globalping API and the response it got, as the smoke script records it. */
export const GlobalpingExchange = z.object({
  request: z.object({
    method: z.enum(['GET', 'POST']),
    /** Relative to `GLOBALPING_API_URL`, e.g. `/measurements`. */
    path: z.string(),
    body: z.unknown().optional(),
    ifNoneMatch: z.string().nullable().optional(),
  }),
  response: z.object({ status: z.number().int(), etag: z.string().nullable(), body: z.unknown().optional() }),
});
export type GlobalpingExchange = z.infer<typeof GlobalpingExchange>;

/** A recorded run against the live Globalping API (testing.md §3). */
export const GlobalpingExchanges = z.object({ description: z.string(), exchanges: z.array(GlobalpingExchange) });
export type GlobalpingExchanges = z.infer<typeof GlobalpingExchanges>;

/** Reads `packages/contracts/fixtures/globalping/<name>.json` and checks it. */
export async function loadGlobalpingExchanges(name: string): Promise<GlobalpingExchanges> {
  const text = await readFile(new URL(`${name}.json`, GLOBALPING_EXCHANGES_DIR), 'utf8');
  return GlobalpingExchanges.parse(JSON.parse(text));
}

/**
 * A request to the Globalping API at `apiUrl` in the shape it is recorded in: its method, path,
 * body and `If-None-Match`, never its other headers (so never the token).
 */
export function recordedRequest(apiUrl: string, input: string | URL | Request, init: RequestInit): GlobalpingExchange['request'] {
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
  const method = init.method === 'POST' ? 'POST' : 'GET';
  return {
    method,
    path: url.slice(apiUrl.length),
    ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
    ...(method === 'GET' ? { ifNoneMatch: new Headers(init.headers).get('if-none-match') } : {}),
  };
}

export const FAKE_GLOBALPING_API_URL = 'https://globalping.test/v1';

/** A request the fake received, in the shape it was recorded in. */
export type ReceivedRequest = GlobalpingExchange['request'] & { authorization: string | null };

/** Which measurement a request belongs to: the Route's `mtr`, the HTTP Check's `http` or the Delegation Path's `dns`. */
type Stream = 'mtr' | 'http' | 'dns';

const SideMeasurementPost = z.object({ type: z.enum(['http', 'dns']) });
const CreatedId = z.object({ id: z.string() });

/** The ID of the measurement `path` polls, if it polls one. */
const polledId = (path: string) => /^\/measurements\/([^/]+)$/.exec(path)?.[1];

/** Tells the measurements' requests apart, learning each `http` and `dns` measurement's ID from its creation. */
function streamSorter() {
  const streamOfId = new Map<string, Stream>();
  return {
    streamOf(request: GlobalpingExchange['request']): Stream {
      if (request.method === 'POST') return SideMeasurementPost.safeParse(request.body).data?.type ?? 'mtr';
      const id = polledId(request.path);
      return (id !== undefined && streamOfId.get(id)) || 'mtr';
    },
    created(stream: Stream, body: unknown) {
      const id = CreatedId.safeParse(body).data?.id;
      if (id !== undefined) streamOfId.set(id, stream);
    },
  };
}

/** A replayable list of responses: each request gets the next one, then the last one again. */
function replay(exchanges: readonly GlobalpingExchange[]) {
  let served = 0;
  return () => {
    served += 1;
    return exchanges[Math.min(served, exchanges.length) - 1];
  };
}

/**
 * A `fetch` that answers each request with the next recorded response, with no network access.
 * The Route's `mtr`, the HTTP Check's `http` and the Delegation Path's `dns` exchanges are
 * replayed separately, as the measurements are polled side by side. `requests` lists what it was
 * asked for the `mtr`, `httpRequests` for the `http` and `dnsRequests` for the `dns`, so a test
 * can compare them with what was recorded.
 * Once a recording runs out, it keeps answering with its last response; with none, the request
 * fails as if Globalping could not be reached.
 */
export function fakeGlobalpingFetch(exchanges: readonly GlobalpingExchange[]) {
  const recorded = streamSorter();
  const byStream: Record<Stream, GlobalpingExchange[]> = { mtr: [], http: [], dns: [] };
  for (const exchange of exchanges) {
    const stream = recorded.streamOf(exchange.request);
    byStream[stream].push(exchange);
    recorded.created(stream, exchange.response.body);
  }
  const next = { mtr: replay(byStream.mtr), http: replay(byStream.http), dns: replay(byStream.dns) };
  const received = streamSorter();
  const requests: Record<Stream, ReceivedRequest[]> = { mtr: [], http: [], dns: [] };

  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    init.signal?.throwIfAborted();
    const request = recordedRequest(FAKE_GLOBALPING_API_URL, input, init);
    const stream = received.streamOf(request);
    requests[stream].push({ ...request, authorization: new Headers(init.headers).get('authorization') });
    const exchange = next[stream]();
    if (!exchange) throw new TypeError('fetch failed');
    const { status, etag, body } = exchange.response;
    if (request.method === 'POST') received.created(stream, body);
    const responseHeaders = new Headers(etag === null ? {} : { etag });
    if (body === undefined) return new Response(null, { status, headers: responseHeaders });
    responseHeaders.set('content-type', 'application/json');
    return new Response(JSON.stringify(body), { status, headers: responseHeaders });
  };
  return { fetch, requests: requests.mtr, httpRequests: requests.http, dnsRequests: requests.dns };
}

/** The parts of a recorded measurement body that `inProgressPoll` rewrites; the rest is kept as recorded. */
const RecordedMeasurement = z
  .object({ results: z.array(z.object({ result: z.object({ hops: z.array(z.unknown()) }).loose() }).loose()).min(1) })
  .loose();

/**
 * A synthetic poll of a recorded measurement while it is still in progress: its first `settled`
 * Hops, then one TTL still waiting for its first reply, as Globalping lists one mid-measurement.
 */
export function inProgressPoll(finished: GlobalpingExchange, settled: number): GlobalpingExchange {
  const body = RecordedMeasurement.parse(finished.response.body);
  const [first, ...others] = body.results;
  if (!first) throw new Error('A recorded measurement has at least one result.');
  const waiting = { asn: [], resolvedAddress: null, resolvedHostname: null, stats: { loss: 0 }, timings: [] };
  const hops = [...first.result.hops.slice(0, settled), waiting];
  const result = { ...first.result, status: 'in-progress', hops };
  return {
    ...finished,
    response: { ...finished.response, body: { ...body, status: 'in-progress', results: [{ ...first, result }, ...others] } },
  };
}
