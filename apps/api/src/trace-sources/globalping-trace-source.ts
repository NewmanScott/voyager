import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Origin, RawHop } from '@voyager/contracts';
import {
  TraceSourceUnavailable,
  type OriginChoice,
  type SourceWarning,
  type TraceRun,
  type TraceSource,
  type TraceSourceRequest,
} from './trace-source.js';

/** Globalping asks clients to wait 500 ms after each response before polling again. */
export const POLL_INTERVAL_MS = 500;

export interface GlobalpingTraceSourceOptions {
  /** `GLOBALPING_API_URL`, e.g. https://api.globalping.io/v1 */
  apiUrl: string;
  /** `GLOBALPING_TOKEN`. `null` calls Globalping unauthenticated, with its lower limits. */
  token: string | null;
  /** `DEFAULT_PROBE_LOCATION`: a `magic` location such as `Virginia+US`. */
  defaultProbeLocation: string;
  /** Defaults to the global `fetch`. Tests replay recorded responses. */
  fetch?: typeof fetch;
  /** The pause between polls. Defaults to a timer that the signal cancels; tests skip it. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

// Globalping's responses, parsed before use (CODING_STANDARDS §3). Only the fields Voyager reads.

const ErrorBody = z.object({ error: z.object({ type: z.string() }) });

const Created = z.object({ id: z.string().min(1) });

const MtrHop = z.object({
  resolvedAddress: z.string().nullable(),
  resolvedHostname: z.string().nullable(),
  stats: z.object({ loss: z.number() }),
  timings: z.array(z.object({ rtt: z.number().nullable().optional() })),
});
type MtrHop = z.infer<typeof MtrHop>;

const MtrResult = z.object({
  status: z.enum(['in-progress', 'finished', 'failed', 'offline']),
  hops: z.array(MtrHop).default([]),
});
type MtrResult = z.infer<typeof MtrResult>;

const Probe = z.object({
  country: z.string(),
  city: z.string().nullable(),
  asn: z.number().int().nullable(),
  network: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
});
type Probe = z.infer<typeof Probe>;

const Measurement = z.object({
  status: z.enum(['in-progress', 'finished']),
  results: z.array(z.object({ probe: Probe, result: MtrResult })),
});
type Measurement = z.infer<typeof Measurement>;

type Location = { country: string } | { magic: string };

/** The Viewer's country if it is a well-formed ISO 3166-1 alpha-2 code, else `null`. */
function countryCode(viewerCountry: string | null): string | null {
  return viewerCountry !== null && /^[A-Z]{2}$/.test(viewerCountry) ? viewerCountry : null;
}

/** "Globalping probe, City, CC (ASN)". */
function toOrigin(probe: Probe): Origin {
  const place = [probe.city, probe.country].filter((part) => part !== null).join(', ');
  const asn = probe.asn === null ? '' : ` (AS${probe.asn})`;
  return {
    kind: 'probe',
    label: `Globalping probe, ${place}${asn}`,
    network: { asn: probe.asn, organisation: probe.network },
    location: {
      city: probe.city,
      country: probe.country,
      point: probe.latitude === null || probe.longitude === null ? null : { lat: probe.latitude, lng: probe.longitude },
      // Globalping gives the Probe's city, not how accurate it is.
      accuracyRadiusKm: null,
    },
  };
}

/**
 * Names mtr gives a Hop from the Probe's own host files rather than reverse DNS: systemd's alias
 * for the default gateway. Shown as no hostname.
 */
const LOCAL_ALIASES = new Set(['_gateway']);

/** The RTT of each timed reply at this TTL; a probe that got no reply has no RTT. */
const replyRtts = (hop: MtrHop) => hop.timings.flatMap((timing) => (typeof timing.rtt === 'number' ? [timing.rtt] : []));

/** Rounds to the microsecond, the precision mtr reports. */
const toMs = (value: number) => Math.round(value * 1000) / 1000;

/**
 * One mtr hop as the Hop at TTL `index`. The RTTs come from the individual replies: Globalping's
 * own `stats.avg` is rounded to 0.1 ms and can exceed `stats.max`. Globalping reports one address
 * per TTL (its Probe keeps the last responder when several answer, as under load balancing), so
 * there are no other responders to list.
 */
function toRawHop(hop: MtrHop, index: number): RawHop {
  const rtts = replyRtts(hop);
  // An address with no timed reply has no RTT to show, so it is shown as a Hop that didn't answer.
  if (hop.resolvedAddress === null || rtts.length === 0) return { index, kind: 'silent', lossPercent: hop.stats.loss };
  return {
    index,
    kind: 'responding',
    ip: hop.resolvedAddress,
    hostname:
      hop.resolvedHostname === null || hop.resolvedHostname === hop.resolvedAddress || LOCAL_ALIASES.has(hop.resolvedHostname)
        ? null
        : hop.resolvedHostname,
    rtt: {
      minMs: toMs(Math.min(...rtts)),
      avgMs: toMs(rtts.reduce((sum, rtt) => sum + rtt, 0) / rtts.length),
      maxMs: toMs(Math.max(...rtts)),
      samples: rtts.length,
    },
    lossPercent: hop.stats.loss,
  };
}

/** The Hops of the measurement's latest poll, kept for a run that stops before it finishes. */
interface Progress {
  hops: readonly MtrHop[];
}

/**
 * The Hops of an unfinished measurement that can be shown honestly: every TTL up to the last one
 * with a timed reply. A TTL before it with no reply is Silent so far; a TTL after it may still be
 * waiting for its first reply, so it is left out rather than shown as Silent.
 */
function settled(hops: readonly MtrHop[]): readonly MtrHop[] {
  const last = hops.findLastIndex((hop) => hop.resolvedAddress !== null && replyRtts(hop).length > 0);
  return hops.slice(0, last + 1);
}

/**
 * The default Trace Source (ADR-0002): a Globalping `mtr` measurement against the Destination IP
 * from a Probe in the Viewer's country, or from `DEFAULT_PROBE_LOCATION` with
 * `PROBE_LOCATION_FALLBACK`. A Globalping error, an exhausted quota or no Probe makes the run
 * unavailable (`TraceSourceUnavailable`); it never falls back to another Trace Source. The HTTP
 * Check is not run yet (#20), so `httpCheck` is `null`.
 */
export class GlobalpingTraceSource implements TraceSource {
  readonly kind = 'globalping';
  private readonly fetch: typeof fetch;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(private readonly options: GlobalpingTraceSourceOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.wait = options.wait ?? ((ms, signal) => delay(ms, undefined, { signal }));
  }

  start(request: TraceSourceRequest): TraceRun {
    let resolveOrigin: (choice: OriginChoice) => void = () => {};
    let rejectOrigin: (error: unknown) => void = () => {};
    const origin = new Promise<OriginChoice>((resolve, reject) => {
      resolveOrigin = resolve;
      rejectOrigin = reject;
    });
    const progress: Progress = { hops: [] };
    const finished = this.measure(request, resolveOrigin, progress);
    // A failure reaches the caller through `origin` while it is pending, and always through `hops`.
    // Rejecting an `origin` that has already resolved does nothing.
    finished.catch(rejectOrigin);
    origin.catch(() => {
      // Handled by whoever awaits `origin`; a caller that only reads `hops` sees the same failure there.
    });
    return { origin, hops: this.hops(finished, progress), httpCheck: Promise.resolve(null) };
  }

  /**
   * Creates the measurement and polls it until it finishes, resolving the Origin on the way and
   * keeping the latest Hops in `progress`.
   */
  private async measure(
    request: TraceSourceRequest,
    onOrigin: (choice: OriginChoice) => void,
    progress: Progress,
  ): Promise<MtrResult> {
    const { signal } = request;
    const { id, warnings } = await this.create(request);
    let originFound = false;
    let etag: string | null = null;
    let measurement: Measurement | null = null;
    for (;;) {
      const response = await this.call(`/measurements/${id}`, {
        signal,
        headers: etag === null ? {} : { 'if-none-match': etag },
      });
      // 304 Not Modified: the measurement is unchanged since the last poll.
      if (response.status !== 304 || measurement === null) {
        if (!response.ok) throw await unavailable(response, 'polling the measurement');
        measurement = await parse(response, Measurement, 'measurement');
        etag = response.headers.get('etag');
      }
      const first = measurement.results[0];
      if (!first) throw new TraceSourceUnavailable('The Globalping measurement has no Probe.');
      if (!originFound) {
        originFound = true;
        onOrigin({ origin: toOrigin(first.probe), warnings });
      }
      progress.hops = first.result.hops;
      if (measurement.status === 'finished') return first.result;
      await this.wait(POLL_INTERVAL_MS, signal);
    }
  }

  /**
   * Creates the `mtr` measurement in the Viewer's country, or at `DEFAULT_PROBE_LOCATION` with
   * `PROBE_LOCATION_FALLBACK` if the country is unknown or has no Probe.
   */
  private async create(request: TraceSourceRequest): Promise<{ id: string; warnings: SourceWarning[] }> {
    const { defaultProbeLocation } = this.options;
    const country = countryCode(request.viewerCountry);
    if (country !== null) {
      const id = await this.post(request, { country });
      if (id !== null) return { id, warnings: [] };
    }
    const id = await this.post(request, { magic: defaultProbeLocation });
    if (id === null) throw new TraceSourceUnavailable(`Globalping has no Probe available at ${defaultProbeLocation}.`);
    const message =
      country === null
        ? `The Viewer's country is unknown, so the Route was measured from the default location (${defaultProbeLocation}).`
        : `No Probe was found in ${country}, so the Route was measured from the default location (${defaultProbeLocation}).`;
    return { id, warnings: [{ code: 'PROBE_LOCATION_FALLBACK', message }] };
  }

  /** The new measurement's ID, or `null` when no Probe matches `location`. */
  private async post(request: TraceSourceRequest, location: Location): Promise<string | null> {
    const response = await this.call('/measurements', {
      method: 'POST',
      signal: request.signal,
      headers: { 'content-type': 'application/json' },
      // The IP literal, never the hostname: it might resolve differently on the Probe (security.md §4).
      body: JSON.stringify({ type: 'mtr', target: request.destinationIp, locations: [location], limit: 1 }),
    });
    if (response.status === 422) {
      const error = ErrorBody.safeParse(await response.json().catch(() => null));
      if (error.data?.error.type === 'no_probes_found') return null;
      throw new TraceSourceUnavailable(`Globalping refused the measurement (422 ${error.data?.error.type ?? 'no details'}).`);
    }
    if (!response.ok) throw await unavailable(response, 'creating the measurement');
    return (await parse(response, Created, 'created measurement')).id;
  }

  /** One request to Globalping. A network error makes the run unavailable; an abort is passed on. */
  private async call(
    path: string,
    init: { method?: 'POST'; signal: AbortSignal; headers: Record<string, string>; body?: string },
  ): Promise<Response> {
    const { token, apiUrl } = this.options;
    const headers = token === null ? init.headers : { ...init.headers, authorization: `Bearer ${token}` };
    try {
      return await this.fetch(`${apiUrl}${path}`, { ...init, headers });
    } catch (error) {
      if (init.signal.aborted) throw error;
      throw new TraceSourceUnavailable('Globalping could not be reached.', { cause: error });
    }
  }

  /**
   * The Route once the measurement has finished, all at once. A Probe whose mtr failed partway
   * still yields the Hops it found before the run becomes unavailable. If polling fails or the
   * Trace is aborted first, the settled Hops of the last poll are yielded before the error is
   * passed on, so a Trace that already has a Route ends truncated rather than failed.
   */
  private async *hops(finished: Promise<MtrResult>, progress: Progress): AsyncGenerator<RawHop> {
    let result: MtrResult;
    try {
      result = await finished;
    } catch (error) {
      for (const [i, hop] of settled(progress.hops).entries()) yield toRawHop(hop, i + 1);
      throw error;
    }
    for (const [i, hop] of result.hops.entries()) yield toRawHop(hop, i + 1);
    if (result.status !== 'finished') {
      throw new TraceSourceUnavailable(`The Globalping Probe's mtr ended as ${result.status}.`);
    }
  }
}

/** Why Globalping refused a request: 429 is the rate limit or quota; anything else is an error. */
async function unavailable(response: Response, doing: string): Promise<TraceSourceUnavailable> {
  const error = ErrorBody.safeParse(await response.json().catch(() => null));
  const what = response.status === 429 ? 'Globalping rate limit or quota reached' : 'Globalping error';
  return new TraceSourceUnavailable(`${what} while ${doing} (${response.status} ${error.data?.error.type ?? 'no details'}).`);
}

/** A Globalping response body, or an unavailable run if it isn't the expected shape. */
async function parse<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const result = schema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new TraceSourceUnavailable(`Globalping sent an unexpected ${what}.`, { cause: result.error });
  return result.data;
}
