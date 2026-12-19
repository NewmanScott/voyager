import { z } from 'zod';
import type { IpmapAnswer } from './placement.js';

/**
 * RIPE IPmap's answers for a batch of addresses, or `ok: false` when IPmap could not be asked: it
 * failed, timed out or sent something unreadable. An address it was asked for but has no answer
 * for is `none`.
 */
export type IpmapLookup = { ok: true; answers: ReadonlyMap<string, IpmapAnswer> } | { ok: false; error: unknown };

/** RIPE IPmap (architecture.md §3.4). `locate` never throws. */
export interface Ipmap {
  /** Only Responding Hop, Destination and public name server addresses are ever passed here: never a Viewer's IP (security.md §9). */
  locate(ips: readonly string[], signal: AbortSignal): Promise<IpmapLookup>;
}

/** IPmap has no answer for an address, or could not be asked. */
const NONE: IpmapAnswer = { kind: 'none' };

/** IPmap switched off (`IPMAP_ENABLED=false`): knows nothing, and is never unavailable. */
export const noIpmap: Ipmap = {
  locate: (ips) => Promise.resolve({ ok: true, answers: new Map(ips.map((ip) => [ip, NONE])) }),
};

/** The answer `lookup` holds for `ip`: `none` when it has none, or when IPmap was unavailable. */
export function ipmapAnswer(lookup: IpmapLookup, ip: string): IpmapAnswer {
  return lookup.ok ? (lookup.answers.get(ip) ?? NONE) : NONE;
}

export interface IpmapOptions {
  fetch: typeof fetch;
  /** `https://ipmap-api.ripe.net/v1`, with no trailing slash. */
  apiUrl: string;
  /** One request may take this long; past it, IPmap is unavailable for that Trace. */
  timeoutMs: number;
  /** How many addresses' answers are remembered; the least recently used is forgotten first. */
  cacheSize: number;
}

/** IPmap's docs ask callers to name themselves (spike 0002). */
const CLIENT = 'voyager';

/**
 * The parts of an IPmap location Voyager reads. Only a location with a `latency` contribution is
 * used: one from a hostname or crowdsourcing alone can be stale or wrong (spike 0002).
 */
const LatencyLocation = z.object({
  cityName: z.string(),
  countryCodeAlpha2: z.string().nullable().optional(),
  latitude: z.number(),
  longitude: z.number(),
  contributions: z.object({
    latency: z.object({ radius: z.object({ maxDistanceMetres: z.number().nonnegative() }) }),
  }),
});

/** The latency engine's verdict for one address, under `metadata.service.contributions`. */
const LatencyEngine = z.object({
  latency: z.object({ metadata: z.object({ anycast: z.boolean().nullable().optional() }) }),
});

/**
 * The response of `GET /locate/all`, also the shape of the recordings the fake IPmap answers from.
 * Data from outside: each address is parsed on its own. Other fields are kept, and not read.
 */
export const LocateAllResponse = z
  .object({
    data: z.record(z.string(), z.unknown()),
    metadata: z.object({ service: z.object({ contributions: z.record(z.string(), z.unknown()) }) }).loose(),
  })
  .loose();
export type LocateAllResponse = z.infer<typeof LocateAllResponse>;

function answerFor(ip: string, { data, metadata }: LocateAllResponse): IpmapAnswer {
  const engine = LatencyEngine.safeParse(metadata.service.contributions[ip]);
  if (engine.success && engine.data.latency.metadata.anycast === true) return { kind: 'anycast' };
  const location = LatencyLocation.safeParse(data[ip]);
  if (!location.success) return NONE;
  const { cityName, countryCodeAlpha2, latitude, longitude, contributions } = location.data;
  return {
    kind: 'located',
    location: {
      city: cityName,
      country: countryCodeAlpha2 ?? null,
      point: { lat: latitude, lng: longitude },
      accuracyRadiusKm: contributions.latency.radius.maxDistanceMetres / 1000,
    },
  };
}

/** An IPmap client over its batched `/locate/all` API, with an in-memory LRU cache of answers. */
export function createIpmap({ fetch, apiUrl, timeoutMs, cacheSize }: IpmapOptions): Ipmap {
  // A Map keeps insertion order: the first key is the least recently used.
  const cache = new Map<string, IpmapAnswer>();
  const remember = (ip: string, answer: IpmapAnswer) => {
    cache.delete(ip);
    cache.set(ip, answer);
    while (cache.size > cacheSize) {
      const oldest = cache.keys().next();
      if (oldest.done === true) break;
      cache.delete(oldest.value);
    }
  };

  async function ask(ips: readonly string[], signal: AbortSignal): Promise<LocateAllResponse> {
    const url = new URL(`${apiUrl}/locate/all`);
    url.searchParams.set('resources', ips.join(','));
    url.searchParams.set('client', CLIENT);
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    if (!response.ok) throw new Error(`IPmap answered ${response.status}`);
    return LocateAllResponse.parse(await response.json());
  }

  return {
    async locate(ips, signal) {
      const unique = [...new Set(ips)];
      const missing = unique.filter((ip) => !cache.has(ip));
      if (missing.length > 0) {
        try {
          const response = await ask(missing, signal);
          for (const ip of missing) remember(ip, answerFor(ip, response));
        } catch (error) {
          return { ok: false, error };
        }
      }
      const answers = new Map<string, IpmapAnswer>();
      for (const ip of unique) {
        const answer = cache.get(ip) ?? NONE;
        remember(ip, answer);
        answers.set(ip, answer);
      }
      return { ok: true, answers };
    },
  };
}
