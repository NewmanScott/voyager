import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { CountryCode, HttpCheck, Origin, RawDelegationPath, RawDelegationReply, RawHop } from '@voyager/contracts';
import {
  TraceSourceUnavailable,
  UnusableDelegationPath,
  unansweredCheck,
  type OriginChoice,
  type SourceWarning,
  type TraceRun,
  type TraceSource,
  type TraceSourceRequest,
} from './trace-source.js';

/** Globalping asks clients to wait 500 ms after each response before polling again. */
const POLL_INTERVAL_MS = 500;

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

/** A timing in ms, or `null` when the Probe did not measure it (`dns` for an IP target, `tls` for HTTP). */
const Timing = z.number().nonnegative().nullable().optional();

const HttpResult = z.object({
  status: z.enum(['in-progress', 'finished', 'failed', 'offline']),
  statusCode: z.number().int().nullable().optional(),
  headers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).nullable().optional(),
  /** The status line and headers as received, e.g. `HTTP/1.1 301`, or why the request failed. */
  rawOutput: z.string().nullable().optional(),
  timings: z
    .object({ total: Timing, dns: Timing, tcp: Timing, tls: Timing, firstByte: Timing, download: Timing })
    .nullable()
    .optional(),
});
type HttpResult = z.infer<typeof HttpResult>;

const Probe = z.object({
  country: z.string(),
  city: z.string().nullable(),
  asn: z.number().int().nullable(),
  network: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
});
type Probe = z.infer<typeof Probe>;

/** A measurement as Globalping reports it, with one result per Probe. Voyager asks for one Probe. */
interface Measurement<R> {
  status: 'in-progress' | 'finished';
  results: { probe: Probe; result: R }[];
}

function measurementOf<R>(result: z.ZodType<R>): z.ZodType<Measurement<R>> {
  return z.object({ status: z.enum(['in-progress', 'finished']), results: z.array(z.object({ probe: Probe, result })) });
}

/** One name server's reply in a `dns` measurement with `trace`: `resolver` is the server asked. */
const DnsReply = z.object({
  resolver: z.string(),
  answers: z.array(z.object({ name: z.string(), type: z.string(), value: z.string() })),
  timings: z.object({ total: z.number().nonnegative() }),
});

const DnsResult = z.object({
  status: z.enum(['in-progress', 'finished', 'failed', 'offline']),
  /** dig's own output: the only place it shows the address of each server it asked. */
  rawOutput: z.string().nullable().optional(),
  hops: z.array(DnsReply).default([]),
});
type DnsResult = z.infer<typeof DnsResult>;

const MtrMeasurement = measurementOf(MtrResult);
const HttpMeasurement = measurementOf(HttpResult);
const DnsMeasurement = measurementOf(DnsResult);

/** Globalping's answer to a request it refuses as invalid: `params` names each bad field. */
const ValidationError = z.object({
  error: z.object({ type: z.literal('validation_error'), params: z.record(z.string(), z.unknown()) }),
});

type Location = { country: CountryCode } | { magic: string };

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
 * own `stats.avg` is rounded to 0.1 ms and can exceed `stats.max`. Globalping's mtr JSON has one
 * address per TTL, so there are no other responders to list.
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

/** The path and query of a Target, as Globalping's `http` request takes them: the query without its `?`. */
function splitPath(pathAndQuery: string): { path: string; query?: string } {
  const at = pathAndQuery.indexOf('?');
  if (at === -1) return { path: pathAndQuery };
  const query = pathAndQuery.slice(at + 1);
  return query === '' ? { path: pathAndQuery.slice(0, at) } : { path: pathAndQuery.slice(0, at), query };
}

/** The protocol in a raw HTTP status line such as `HTTP/1.1 301`. */
const STATUS_LINE = /^(HTTP\/[\d.]+) /;

/**
 * A settled `http` result as an HTTP Check. A response, whatever its status code, is `ok`; no
 * response (a connection or TLS error, or the Probe going offline) is `failed`. A redirect is
 * shown, not followed (OQ-1): its `Location` header is kept.
 */
function toHttpCheck(result: HttpResult): HttpCheck {
  const timings = {
    totalMs: result.timings?.total ?? null,
    dnsMs: result.timings?.dns ?? null,
    tcpMs: result.timings?.tcp ?? null,
    tlsMs: result.timings?.tls ?? null,
    firstByteMs: result.timings?.firstByte ?? null,
    downloadMs: result.timings?.download ?? null,
  };
  const statusCode = result.statusCode ?? null;
  if (result.status !== 'finished' || statusCode === null) return unansweredCheck('failed', timings);
  const location = result.headers?.location;
  const redirectLocation = statusCode >= 300 && statusCode < 400 ? ([location].flat()[0] ?? null) : null;
  const protocol = STATUS_LINE.exec(result.rawOutput ?? '')?.[1] ?? null;
  return { outcome: 'ok', statusCode, redirectLocation, timings, protocol };
}

/** dig's line for each reply it received, e.g. `;; Received 1184 bytes from 199.7.83.42#53(l.root-servers.net) in 0 ms`. */
const RECEIVED_LINE = /^;; Received \d+ bytes from ([^#\s]+)#\d+\(([^)]+)\)/gm;

/** A name without DNS's trailing dot. */
const withoutRoot = (name: string) => (name.endsWith('.') ? name.slice(0, -1) : name);

/** Whether two DNS names are the same name: case and the trailing dot don't count. */
const sameName = (a: string, b: string) => withoutRoot(a).toLowerCase() === withoutRoot(b).toLowerCase();

/**
 * A settled `dns` result with `trace` as the Delegation Path of `hostname`. Throws
 * `UnusableDelegationPath` with the reason when it isn't one (#100). Globalping calls each reply
 * a hop. Reply 0 is the Probe's own resolver listing the root servers, and is left out; each later reply is from the server it names, speaking for the
 * zone the reply before it delegated to. The last reply is the Answer, and must answer for
 * `hostname`; a CNAME there is its alias.
 */
function toDelegationPath(result: DnsResult, hostname: string): RawDelegationPath {
  const [listing, ...asked] = result.hops;
  if (result.status !== 'finished') throw new UnusableDelegationPath('not-finished');
  if (listing === undefined) throw new UnusableDelegationPath('too-few-replies');
  // dig lists the replies in the order it received them, so each server's line is the next one naming it.
  let received = [...(result.rawOutput ?? '').matchAll(RECEIVED_LINE)];
  const replies: RawDelegationReply[] = [];
  for (const [i, reply] of asked.entries()) {
    const zone = result.hops[i]?.answers.find((answer) => answer.type === 'NS')?.name;
    if (zone === undefined) throw new UnusableDelegationPath('no-zone');
    const at = received.findIndex((line) => line[2] !== undefined && sameName(line[2], reply.resolver));
    const ip = received[at]?.[1] ?? null;
    if (at !== -1) received = received.slice(at + 1);
    replies.push({ zone, server: reply.resolver, ip, timeMs: reply.timings.total });
  }
  const answer = replies.at(-1);
  const answering = asked.at(-1);
  if (answer === undefined || answering === undefined || replies.length < 2) throw new UnusableDelegationPath('too-few-replies');
  const forHostname = answering.answers.filter((record) => sameName(record.name, hostname));
  const cname = forHostname.find((record) => record.type === 'CNAME');
  if (cname === undefined && !forHostname.some((record) => record.type === 'A')) throw new UnusableDelegationPath('no-answer');
  return { referrals: replies.slice(0, -1), answer: { ...answer, alias: cname === undefined ? null : withoutRoot(cname.value) } };
}

/**
 * The default Trace Source (ADR-0002): a Globalping `mtr` measurement against the Destination IP
 * from a Probe in the Viewer's country, or from `DEFAULT_PROBE_LOCATION` with
 * `PROBE_LOCATION_FALLBACK`, an `http` measurement on the same Probe for the HTTP Check, and a
 * `dns` measurement with `trace` there for the Delegation Path when the Target has a hostname. A
 * Globalping error, an exhausted quota or no Probe makes the run unavailable
 * (`TraceSourceUnavailable`); it never falls back to another Trace Source.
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
    const created = this.create(request);
    const finished = this.measure(created, request.signal, resolveOrigin, progress);
    // A failure reaches the caller through `origin` while it is pending, and always through `hops`.
    // Rejecting an `origin` that has already resolved does nothing.
    finished.catch(rejectOrigin);
    origin.catch(() => {
      // Handled by whoever awaits `origin`; a caller that only reads `hops` sees the same failure there.
    });
    // Created as soon as the `mtr` has its ID, so it runs on the same Probe alongside the Route.
    const httpCheckWarnings: SourceWarning[] = [];
    const httpCheck = created.then(({ id }) => this.runHttpCheck(request, id, httpCheckWarnings));
    httpCheck.catch(() => {
      // Handled by whoever awaits `httpCheck`; a failed `mtr` also fails `hops`.
    });
    // Also on the mtr's Probe, so the Delegation Path is the one the Route's Probe saw.
    const delegationPath = created.then(({ id }) => this.runDelegationPath(request, id));
    delegationPath.catch(() => {
      // Handled by whoever awaits `delegationPath`.
    });
    return { origin, hops: this.hops(finished, progress), httpCheck, httpCheckWarnings, delegationPath };
  }

  /**
   * Polls the `mtr` measurement until it finishes, resolving the Origin on the first poll and
   * keeping the latest Hops in `progress`.
   */
  private async measure(
    created: Promise<{ id: string; warnings: SourceWarning[] }>,
    signal: AbortSignal,
    onOrigin: (choice: OriginChoice) => void,
    progress: Progress,
  ): Promise<MtrResult> {
    const { id, warnings } = await created;
    let originFound = false;
    return this.poll(id, MtrMeasurement, signal, ({ probe, result }) => {
      if (!originFound) {
        originFound = true;
        onOrigin({ origin: toOrigin(probe), warnings });
      }
      progress.hops = result.hops;
    });
  }

  /**
   * Runs the HTTP Check as an `http` measurement on the `mtr` measurement's Probe and waits for it.
   * If Globalping refuses the Host override, the Probe resolves the hostname itself instead, and
   * `HOST_OVERRIDE_UNSUPPORTED` is added to `warnings` at once, so it holds whatever happens next.
   */
  private async runHttpCheck(request: TraceSourceRequest, mtrId: string, warnings: SourceWarning[]): Promise<HttpCheck> {
    let id = await this.postHttp(request, mtrId, { hostOverride: true });
    if (id === null) {
      id = await this.postHttp(request, mtrId, { hostOverride: false });
      if (id === null) throw new TraceSourceUnavailable('Globalping refused the HTTP Check without a Host override too.');
      warnings.push({
        code: 'HOST_OVERRIDE_UNSUPPORTED',
        message: `The HTTP Check could not send ${request.hostname} as the Host to ${request.destinationIp}, so the Probe resolved ${request.hostname} itself and may have checked a different IP.`,
      });
    }
    const result = await this.poll(id, HttpMeasurement, request.httpCheckSignal, () => {});
    return toHttpCheck(result);
  }

  /**
   * Measures the Delegation Path of the Target's hostname as a `dns` measurement with `trace` on
   * the `mtr` measurement's Probe, or `null` for an IP-literal Target; `UnusableDelegationPath` for
   * a result that isn't one. It stops with `delegationPathSignal`, never with the HTTP Check
   * (#100). Errors never name the servers asked: they would show where the Probe is
   * (security.md §9).
   */
  private async runDelegationPath(request: TraceSourceRequest, mtrId: string): Promise<RawDelegationPath | null> {
    const hostname = request.delegationHostname;
    if (hostname === null) return null;
    const response = await this.call('/measurements', {
      method: 'POST',
      signal: request.delegationPathSignal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'dns',
        target: hostname,
        locations: mtrId,
        measurementOptions: { trace: true, query: { type: 'A' } },
      }),
    });
    if (!response.ok) throw await unavailable(response, 'creating the Delegation Path measurement');
    const { id } = await parse(response, Created, 'created measurement');
    const result = await this.poll(id, DnsMeasurement, request.delegationPathSignal, () => {});
    return toDelegationPath(result, hostname);
  }

  /** Polls a measurement until it finishes, calling `onPoll` with its one Probe's result after each poll. */
  private async poll<R>(
    id: string,
    schema: z.ZodType<Measurement<R>>,
    signal: AbortSignal,
    onPoll: (probeResult: { probe: Probe; result: R }) => void,
  ): Promise<R> {
    let etag: string | null = null;
    let measurement: Measurement<R> | null = null;
    for (;;) {
      const response = await this.call(`/measurements/${id}`, {
        signal,
        headers: etag === null ? {} : { 'if-none-match': etag },
      });
      // 304 Not Modified: the measurement is unchanged since the last poll.
      if (response.status !== 304 || measurement === null) {
        if (!response.ok) throw await unavailable(response, 'polling the measurement');
        measurement = await parse(response, schema, 'measurement');
        etag = response.headers.get('etag');
      }
      const probeResult = measurement.results[0];
      if (!probeResult) throw new TraceSourceUnavailable('The Globalping measurement has no Probe.');
      onPoll(probeResult);
      if (measurement.status === 'finished') return probeResult.result;
      await this.wait(POLL_INTERVAL_MS, signal);
    }
  }

  /**
   * Creates the `mtr` measurement in the Viewer's country, or at `DEFAULT_PROBE_LOCATION` with
   * `PROBE_LOCATION_FALLBACK` if the country is unknown or has no Probe.
   */
  private async create(request: TraceSourceRequest): Promise<{ id: string; warnings: SourceWarning[] }> {
    const { defaultProbeLocation } = this.options;
    const country = request.viewerCountry;
    if (country !== null) {
      const id = await this.postMtr(request, { country });
      if (id !== null) return { id, warnings: [] };
    }
    const id = await this.postMtr(request, { magic: defaultProbeLocation });
    if (id === null) throw new TraceSourceUnavailable(`Globalping has no Probe available at ${defaultProbeLocation}.`);
    const message =
      country === null
        ? `The Viewer's country is unknown, so the Route was measured from the default location (${defaultProbeLocation}).`
        : `No Probe was found in the Viewer's country, so the Route was measured from the default location (${defaultProbeLocation}).`;
    return { id, warnings: [{ code: 'PROBE_LOCATION_FALLBACK', message }] };
  }

  /** The new `mtr` measurement's ID, or `null` when no Probe matches `location`. */
  private async postMtr(request: TraceSourceRequest, location: Location): Promise<string | null> {
    const response = await this.call('/measurements', {
      method: 'POST',
      signal: request.signal,
      headers: { 'content-type': 'application/json' },
      // The IP literal, never the hostname: it might resolve differently on the Probe (security.md §4).
      body: JSON.stringify({ type: 'mtr', target: request.destinationIp, locations: [location], limit: 1 }),
    });
    if (response.status === 422) {
      const error = await readBody(response, ErrorBody);
      if (error.data?.error.type === 'no_probes_found') return null;
      throw new TraceSourceUnavailable(`Globalping refused the measurement (422 ${error.data?.error.type ?? 'no details'}).`);
    }
    if (!response.ok) throw await unavailable(response, 'creating the measurement');
    return (await parse(response, Created, 'created measurement')).id;
  }

  /**
   * The new `http` measurement's ID, on the Probe of the `mtr` measurement `mtrId`: a `HEAD` of the
   * Target's path and query, with its scheme, on the default port (security.md §3). With
   * `hostOverride`, it targets the Destination IP and sends the hostname as the Host (and SNI);
   * `null` when Globalping refuses that override.
   */
  private async postHttp(
    request: TraceSourceRequest,
    mtrId: string,
    { hostOverride }: { hostOverride: boolean },
  ): Promise<string | null> {
    const { destinationIp, hostname } = request;
    // An IP-literal Target is its own Host: Globalping accepts only a domain name as `host`.
    const host = hostOverride && hostname !== destinationIp ? { host: hostname } : {};
    const body = {
      type: 'http',
      // Without the override, the Probe resolves the hostname itself: the fallback agreed on #20,
      // flagged to the Viewer with HOST_OVERRIDE_UNSUPPORTED.
      target: hostOverride ? destinationIp : hostname,
      locations: mtrId,
      measurementOptions: {
        protocol: request.scheme === 'https' ? 'HTTPS' : 'HTTP',
        request: { method: 'HEAD', ...splitPath(request.path), ...host },
      },
    };
    const response = await this.call('/measurements', {
      method: 'POST',
      signal: request.httpCheckSignal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.status === 400 && 'host' in host) {
      const error = await readBody(response.clone(), ValidationError);
      if (error.data && 'measurementOptions.request.host' in error.data.error.params) return null;
    }
    if (!response.ok) throw await unavailable(response, 'creating the HTTP Check');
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
  const error = await readBody(response, ErrorBody);
  const what = response.status === 429 ? 'Globalping rate limit or quota reached' : 'Globalping error';
  return new TraceSourceUnavailable(`${what} while ${doing} (${response.status} ${error.data?.error.type ?? 'no details'}).`);
}

/** A Globalping response body checked against `schema`. */
async function readBody<T>(response: Response, schema: z.ZodType<T>): Promise<z.ZodSafeParseResult<T>> {
  // A body that is empty or not JSON is read as `null`, which fails the check like any wrong shape.
  return schema.safeParse(await response.json().catch(() => null));
}

/** A Globalping response body, or an unavailable run if it isn't the expected shape. */
async function parse<T>(response: Response, schema: z.ZodType<T>, what: string): Promise<T> {
  const result = await readBody(response, schema);
  if (!result.success) throw new TraceSourceUnavailable(`Globalping sent an unexpected ${what}.`, { cause: result.error });
  return result.data;
}
