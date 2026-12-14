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

export const FAKE_GLOBALPING_API_URL = 'https://globalping.test/v1';

/** A request the fake received, in the shape it was recorded in. */
export type ReceivedRequest = GlobalpingExchange['request'] & { authorization: string | null };

/**
 * A `fetch` that answers each request with the next recorded response, with no network access.
 * `requests` lists what it was asked, so a test can compare it with what was recorded. Once the
 * recording runs out, it keeps answering with its last response.
 */
export function fakeGlobalpingFetch(exchanges: readonly GlobalpingExchange[]) {
  const requests: ReceivedRequest[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    init.signal?.throwIfAborted();
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init.headers);
    const method = init.method === 'POST' ? 'POST' : 'GET';
    requests.push({
      method,
      path: url.href.slice(FAKE_GLOBALPING_API_URL.length),
      ...(typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {}),
      ...(method === 'GET' ? { ifNoneMatch: headers.get('if-none-match') } : {}),
      authorization: headers.get('authorization'),
    });
    const exchange = exchanges[Math.min(requests.length, exchanges.length) - 1];
    if (!exchange) throw new TypeError('fetch failed');
    const { status, etag, body } = exchange.response;
    const responseHeaders = new Headers(etag === null ? {} : { etag });
    if (body === undefined) return new Response(null, { status, headers: responseHeaders });
    responseHeaders.set('content-type', 'application/json');
    return new Response(JSON.stringify(body), { status, headers: responseHeaders });
  };
  return { fetch, requests };
}
