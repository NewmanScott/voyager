import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type {
  CountryCode,
  DelegationPath,
  Destination,
  DnsResult,
  FailureCode,
  Hop,
  HttpCheck,
  Phase,
  PlacementSource,
  RawDelegationPath,
  ProblemCode,
  RawDelegationReply,
  Target,
  TargetProblemCode,
  Trace,
  TraceEvent,
  TraceSummary,
  Warning,
  WarningCode,
} from '@voyager/contracts';
import type { Dns, DnsFailureCode } from '../dns/dns.js';
import {
  enrichDelegationReply,
  enrichDestination,
  enrichHop,
  ipmapAnswer,
  referenceFor,
  type CountryEdges,
  type GeoDatabase,
  type Ipmap,
  type IpmapAnswer,
  type IpmapEvidence,
  type IpmapLookup,
  type Reference,
} from '../enrichment/enrichment.js';
import type { EventListener, TraceStore } from '../store/store.js';
import { parseTarget, type AllowedIp, type DestinationLookup } from '../target/target.js';
import {
  TraceSourceUnavailable,
  UnusableDelegationPath,
  publicAddress,
  toHop,
  unansweredCheck,
  type SourceWarning,
  type TraceRun,
  type TraceSource,
  type UnusableDelegationPathReason,
} from '../trace-sources/trace-source.js';
import { summarise } from './summary.js';

/** An event in a Trace's log with its SSE `id`; `http/` formats these without importing `store/`. */
export type { StoredEvent } from '../store/store.js';

export interface TracesOptions {
  store: TraceStore;
  dns: Dns;
  /** The one configured Trace Source (ADR-0002). */
  traceSource: TraceSource;
  /** GeoLite2 City and ASN, for Enrichment. */
  geo: GeoDatabase;
  /** The country shapes a country-only Hop's nearest edge is checked against (#45). */
  countries: CountryEdges;
  /** RIPE IPmap, the first placement source (ADR-0006); `noIpmap` when switched off. */
  ipmap: Ipmap;
  now: () => Date;
  /** Every Trace is aborted after this long (`TRACE_TIMEOUT_MS`). */
  traceTimeoutMs: number;
  /** The HTTP Check gives up after this long (`HTTP_CHECK_TIMEOUT_MS`); the Trace goes on. */
  httpCheckTimeoutMs: number;
  /** The Delegation Path is waited for this long from `tracing` (`DELEGATION_PATH_TIMEOUT_MS`); the Trace goes on without it. */
  delegationPathTimeoutMs: number;
  /** A finished Trace is kept this long (`TRACE_TTL_SECONDS`). */
  traceTtlMs: number;
  log: FastifyBaseLogger;
  /** The API's own public hostname, refused as a Target (security.md §3.7). `null` if unknown. */
  apiHostname: string | null;
}

/** What is known about the Viewer who asked for a Trace. */
export interface ViewerContext {
  /** From the Viewer's IP: where the Probe should be. `null` when unknown. */
  country: CountryCode | null;
  /**
   * Counts the Trace against the Viewer's limits, called only once it is accepted. Returns what
   * frees its running slot, which is called when the run settles, or at once on `cancel`.
   */
  acquireSlot: () => () => void;
}

/** A started Trace, or why none was started: the submitted URL was refused, or the store is full. */
export type CreateOutcome =
  | { ok: true; trace: Trace }
  | { ok: false; code: TargetProblemCode; message: string }
  | { ok: false; code: Extract<ProblemCode, 'CAPACITY_EXCEEDED'>; retryAfterSeconds: number };

/** The Destination and how it was found: `dns` is `null` for an IP-literal Target. */
type FoundDestination =
  | { ok: true; destinationIp: AllowedIp; dns: DnsResult | null; allowedCount: number }
  | { ok: false; code: DnsFailureCode };

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** The abort reason when a Trace runs past `TRACE_TIMEOUT_MS`. */
class TraceTimeout extends Error {
  override readonly name = 'TraceTimeout';
}

/** The abort reason when the HTTP Check runs past `HTTP_CHECK_TIMEOUT_MS`. */
class HttpCheckTimeout extends Error {
  override readonly name = 'HttpCheckTimeout';
}

/** The abort reason when the Delegation Path runs past `DELEGATION_PATH_TIMEOUT_MS` (#100). */
class DelegationPathTimeout extends Error {
  override readonly name = 'DelegationPathTimeout';
}

/**
 * Why a hostname Target's Delegation Path was left out, as logged (#100): its own time limit, the
 * Trace's, or what the measurement gave. A Globalping error is logged apart, as `unavailable`.
 */
type DelegationPathLeftOut = 'time-limit' | 'trace-stopped' | UnusableDelegationPathReason;

/**
 * A signal that aborts with `signal`, after `ms` with `reason()`, or on `release`. Release it once
 * the Trace is done with it, so its timer is cleared (CODING_STANDARDS §6).
 */
function timeLimit(signal: AbortSignal, ms: number, reason: () => Error): { signal: AbortSignal; release: () => void } {
  const run = new AbortController();
  const timer = setTimeout(() => {
    run.abort(reason());
  }, ms);
  return {
    signal: AbortSignal.any([signal, run.signal]),
    release: () => {
      clearTimeout(timer);
      run.abort();
    },
  };
}

/** The abort reason when the API shuts down or the Viewer cancels: the Trace stops quietly, with no further event. */
class QuietStop extends Error {
  override readonly name = 'QuietStop';
  constructor(readonly why: 'shutdown' | 'cancelled') {
    super(why);
  }
}

function failureMessage(code: FailureCode, trace: Trace, traceTimeoutMs: number): string {
  const { hostname } = trace.target;
  switch (code) {
    case 'DNS_NO_RESULT':
      return `No DNS records were found for ${hostname}.`;
    case 'DNS_FAILURE':
      return `The DNS lookup for ${hostname} failed or timed out.`;
    case 'NO_IPV4':
      return `${hostname} has only IPv6 addresses, and Voyager traces IPv4 only.`;
    case 'BLOCKED_DESTINATION':
      return `Every IPv4 address of ${hostname} is private or reserved, so it can't be traced.`;
    case 'TRACE_TIMEOUT':
      return `The Trace of ${hostname} took longer than ${traceTimeoutMs / 1000} s.`;
    case 'TRACE_SOURCE_UNAVAILABLE':
      return `No Trace Source could measure ${hostname}.`;
    case 'INTERNAL':
      return 'Unexpected error; no details exposed.';
  }
}

function newTrace(id: string, target: Target, createdAt: string): Trace {
  return {
    id,
    target,
    phase: 'resolving',
    createdAt,
    finishedAt: null,
    expiresAt: null,
    source: null,
    dns: null,
    delegationPath: null,
    destination: null,
    origin: null,
    hops: [],
    httpCheck: null,
    summary: null,
    warnings: [],
    failure: null,
  };
}

/** A settled HTTP Check, and the Warnings about how it was run, whatever its outcome. */
interface SettledHttpCheck {
  check: HttpCheck;
  warnings: readonly SourceWarning[];
  /** For a `timeout` check: whether its own `HTTP_CHECK_TIMEOUT_MS` stopped it, rather than the Trace. */
  byOwnTimeout: boolean;
}

/** Records `next` as the Trace's snapshot and appends `event` to its log. */
type RecordEvent = (next: Trace, event: TraceEvent) => void;

/**
 * `promise`'s value, or `null` if `signal` aborts before it settles. A value it already has wins,
 * even over a signal that has already aborted; a rejection is passed on to the caller.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | null> {
  let onAbort = () => {};
  const aborted = new Promise<null>((resolve) => {
    onAbort = () => {
      resolve(null);
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  // `promise` comes first, so when both have settled already it wins the race.
  return Promise.race([promise, aborted]).finally(() => {
    signal.removeEventListener('abort', onAbort);
  });
}

/** Logs, at `warn`, the failed IPmap attempt `lookup` asked again after, if there was one (#104). */
function logIpmapRetry(lookup: IpmapLookup, log: FastifyBaseLogger): void {
  if (lookup.retriedAfter !== undefined) log.warn({ phase: 'enriching', err: lookup.retriedAfter }, 'IPmap failed; asked again');
}

/** The Destination before enrichment: only its IP is known. */
function unenrichedDestination(destinationIp: AllowedIp): Destination {
  return {
    ip: destinationIp,
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    anycast: false,
  };
}

/**
 * Creates Traces and runs each through its Phases (architecture.md §3.3), recording every change
 * in the store as an event.
 */
export class Traces {
  private readonly running = new Map<string, { controller: AbortController; done: Promise<void>; release: () => void }>();

  constructor(private readonly options: TracesOptions) {}

  /**
   * Parses the URL a Viewer submitted and, if every URL rule and the IP policy allow it, starts a
   * Trace of it. Returns the first snapshot (`resolving`), or the code it was refused with.
   */
  create(url: string, viewer: ViewerContext): CreateOutcome {
    const parsed = parseTarget(url, { apiHostname: this.options.apiHostname });
    if (!parsed.ok) return parsed;
    if (!this.options.store.makeRoom()) {
      // Every stored Trace is running; the oldest is finished by its timeout at the latest.
      const retryAfterSeconds = Math.ceil(this.options.traceTimeoutMs / 1000);
      return { ok: false, code: 'CAPACITY_EXCEEDED', retryAfterSeconds };
    }
    return { ok: true, trace: this.start(parsed.target, parsed.lookup, viewer) };
  }

  /** Starts a Trace of `target`, whose Destination is found as `lookup` says. */
  private start(target: Target, lookup: DestinationLookup, viewer: ViewerContext): Trace {
    const { store, now, traceTimeoutMs } = this.options;
    const at = now().toISOString();
    const trace = newTrace(randomUUID(), target, at);
    store.create(trace);
    store.record(trace.id, trace, { event: 'phase', data: { phase: 'resolving', at } });

    const release = viewer.acquireSlot();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new TraceTimeout());
    }, traceTimeoutMs);
    const done = this.run(trace, lookup, viewer, controller.signal)
      .catch((error: unknown) => {
        // Handled here, at creation, so a crash never becomes an unhandled rejection.
        this.options.log.error({ err: error, traceId: trace.id }, 'Trace run crashed');
      })
      .finally(() => {
        // However the run ended: ready, failed, crashed, timed out, cancelled or shut down.
        clearTimeout(timer);
        this.running.delete(trace.id);
        release();
      });
    this.running.set(trace.id, { controller, done, release });
    return trace;
  }

  /**
   * Cancels the Trace: a running one is aborted quietly, with no further event, and its slot is
   * freed at once rather than when the run settles. Running or finished, it is forgotten now.
   * Returns whether there was a Trace to cancel.
   */
  cancel(id: string): boolean {
    const running = this.running.get(id);
    if (running) {
      running.controller.abort(new QuietStop('cancelled'));
      running.release();
    }
    return this.options.store.forget(id);
  }

  /** The snapshot, or `undefined` if the Trace is unknown or expired. */
  get(id: string): Trace | undefined {
    return this.options.store.get(id);
  }

  /** See `TraceStore.subscribe`: past events after `afterId`, then live ones. */
  subscribe(id: string, afterId: number, listener: EventListener): (() => void) | undefined {
    return this.options.store.subscribe(id, afterId, listener);
  }

  /** Aborts every running Trace quietly and waits for each to stop. */
  async close(): Promise<void> {
    const running = [...this.running.values()];
    for (const { controller } of running) controller.abort(new QuietStop('shutdown'));
    await Promise.all(running.map(({ done }) => done));
  }

  private async run(initial: Trace, lookup: DestinationLookup, viewer: ViewerContext, signal: AbortSignal): Promise<void> {
    const log = this.options.log.child({ traceId: initial.id, hostname: initial.target.hostname });
    let trace = initial;
    const record: RecordEvent = (next, event) => {
      trace = next;
      this.options.store.record(trace.id, trace, event);
    };

    try {
      const found = await this.findDestination(trace.target.hostname, lookup, signal);
      if (!found.ok) {
        this.fail(trace, found.code, record, log);
        return;
      }
      const { destinationIp, dns, allowedCount } = found;
      const located: Trace = { ...trace, dns, destination: unenrichedDestination(destinationIp) };
      if (dns === null) {
        // An IP-literal Target is its own Destination: nothing was resolved, so no `dns` event.
        log.info({ phase: 'resolving', destination: destinationIp }, 'IP literal needs no DNS');
        trace = located;
      } else {
        log.info({ phase: 'resolving', durationMs: dns.durationMs, destination: destinationIp }, 'DNS resolved');
        record(located, { event: 'dns', data: dns });
      }
      if (allowedCount > 1) {
        const warning: Warning = {
          code: 'MULTIPLE_DESTINATIONS',
          message: `DNS returned ${allowedCount} usable IPv4 addresses; only ${destinationIp} is traced.`,
          at: this.options.now().toISOString(),
        };
        record({ ...trace, warnings: [...trace.warnings, warning] }, { event: 'warning', data: warning });
      }
      const summary = await this.traceRoute(() => trace, destinationIp, viewer, signal, record, log);
      const { finished, at } = this.finish({ ...trace, summary }, 'ready');
      record(finished, { event: 'phase', data: { phase: 'ready', at } });
      record(finished, { event: 'completed', data: finished });
      log.info({ phase: 'ready', summary: finished.summary }, 'Trace ready');
    } catch (error) {
      if (signal.reason instanceof TraceTimeout) {
        // Reached only before the first Hop: after it, traceRoute finishes the Trace as truncated.
        this.fail(trace, 'TRACE_TIMEOUT', record, log);
      } else if (signal.reason instanceof QuietStop) {
        log.info({ why: signal.reason.why }, 'Trace stopped');
      } else if (error instanceof TraceSourceUnavailable) {
        log.warn({ err: error, source: trace.source }, 'Trace Source unavailable');
        this.fail(trace, error.code, record, log);
      } else {
        // A bug, not a resolver answer (dns turns those into codes): logged, never exposed.
        log.error({ err: error }, 'Trace crashed');
        this.fail(trace, 'INTERNAL', record, log);
      }
    } finally {
      // A Trace stopped quietly never finished: forget it now.
      const expiresAt = trace.expiresAt === null ? this.options.now() : new Date(trace.expiresAt);
      this.options.store.expireAt(trace.id, expiresAt);
    }
  }

  /**
   * `tracing`, then `enriching`: streams the Origin and each Hop (redacted) as the Trace Source
   * finds them, then the Warnings, the HTTP Check and the summary. A timeout after the first Hop
   * keeps the Hops so far and adds `TRACE_TRUNCATED` (architecture.md §3.3); before it, it throws.
   * `current` reads the latest snapshot, which `record` replaces. Returns the Route's summary.
   */
  private async traceRoute(
    current: () => Trace,
    destinationIp: AllowedIp,
    viewer: ViewerContext,
    signal: AbortSignal,
    record: RecordEvent,
    log: FastifyBaseLogger,
  ): Promise<TraceSummary> {
    const { traceSource } = this.options;
    const tracingStarted = this.options.now();
    const tracingAt = tracingStarted.toISOString();
    record({ ...current(), phase: 'tracing', source: traceSource.kind }, { event: 'phase', data: { phase: 'tracing', at: tracingAt } });

    // The HTTP Check's and the Delegation Path's own time limits, apart from each other (#100).
    // Each also stops once the Trace no longer needs it.
    const httpCheckLimit = timeLimit(signal, this.options.httpCheckTimeoutMs, () => new HttpCheckTimeout());
    const httpCheckSignal = httpCheckLimit.signal;
    const delegationPathLimit = timeLimit(signal, this.options.delegationPathTimeoutMs, () => new DelegationPathTimeout());
    const delegationPathSignal = delegationPathLimit.signal;
    try {
      const { target } = current();
      const url = new URL(target.url);
      const run = traceSource.start({
        destinationIp,
        hostname: target.hostname,
        scheme: target.scheme,
        path: `${url.pathname}${url.search}`,
        // An IP-literal Target was not resolved, so it has no Delegation Path.
        delegationHostname: current().dns === null ? null : target.hostname,
        viewerCountry: viewer.country,
        signal,
        httpCheckSignal,
        delegationPathSignal,
      });
      // Settles on its own, alongside the Route; awaited during `enriching`.
      const httpCheck = this.settleHttpCheck(run, signal, httpCheckSignal, log);
      // Settles alongside the Route too, within its own time limit; recorded just before the HTTP Check.
      const delegationPath = this.settleDelegationPath(run.delegationPath, signal, delegationPathSignal, current, log);

      /** Why the Route stopped early, if it did: kept, not failed, once a Hop has arrived (PRD principle 4). */
      let truncatedBecause: string | null = null;
      try {
        const { origin, warnings } = await run.origin;
        record({ ...current(), origin }, { event: 'origin', data: origin });
        // Only the kind: where the Probe is would give away the Viewer's country (#86).
        log.info({ phase: 'tracing', source: traceSource.kind, origin: origin.kind }, 'Origin chosen');
        for (const { code, message } of warnings) this.warn(current, code, message, record);
        for await (const raw of run.hops) {
          const hop = toHop(raw);
          record({ ...current(), hops: [...current().hops, hop] }, { event: 'hop', data: hop });
        }
      } catch (error) {
        if (current().hops.length === 0) throw error;
        if (signal.reason instanceof TraceTimeout) {
          truncatedBecause = `The Trace stopped after ${this.options.traceTimeoutMs / 1000} s, before the Route was complete.`;
        } else if (error instanceof TraceSourceUnavailable && !signal.aborted) {
          log.warn({ err: error, source: traceSource.kind }, 'Trace Source stopped after the first Hop');
          truncatedBecause = 'The Trace Source stopped before the Route was complete.';
        } else {
          throw error;
        }
      }

      const summary = summarise(current().hops, destinationIp);
      const durationMs = this.options.now().getTime() - tracingStarted.getTime();
      const truncated = truncatedBecause !== null;
      log.info({ phase: 'tracing', durationMs, source: traceSource.kind, hops: summary.hopCount.total, truncated }, 'Route traced');
      if (truncatedBecause !== null) this.warn(current, 'TRACE_TRUNCATED', truncatedBecause, record);
      if (!summary.destinationReached) {
        this.warn(current, 'DESTINATION_NOT_REACHED', `The Route ended before ${destinationIp} answered. Many hosts filter traceroute.`, record);
      }

      // One IPmap request for the whole Route, awaited before GeoLite2 is read (architecture.md §3.4).
      const lookup = this.locateWithIpmap(current(), destinationIp, signal, log);
      const enrichingAt = this.options.now().toISOString();
      const ipmap = await lookup;
      // `enriching` is sent once IPmap has answered, so it carries the enriched Destination.
      const { destination } = current();
      const enrichedDestination =
        destination === null ? null : enrichDestination(destination, this.options.geo, ipmapAnswer(ipmap, destination.ip));
      record({ ...current(), phase: 'enriching', destination: enrichedDestination }, { event: 'phase', data: { phase: 'enriching', at: enrichingAt } });
      if (!ipmap.ok && !signal.aborted) {
        this.warn(current, 'IPMAP_UNAVAILABLE', 'RIPE IPmap could not be reached, so Hops were placed from their hostnames and GeoLite2 alone.', record);
      }
      const reference = this.enrich(current, ipmap, destinationIp, record, log);
      const raw = await delegationPath;
      if (raw !== null) {
        const path = await this.placeDelegationPath(raw, reference, signal, log);
        record({ ...current(), delegationPath: path }, { event: 'delegationPath', data: path });
      }
      const settled = await httpCheck;
      if (settled !== null) this.recordHttpCheck(current, settled, record, log);
      if (signal.reason instanceof QuietStop) throw signal.reason;
      return summarise(current().hops, destinationIp);
    } finally {
      httpCheckLimit.release();
      delegationPathLimit.release();
    }
  }

  /**
   * Asks RIPE IPmap about the Destination and every Responding Hop, in one batch. Only these
   * addresses are sent: Internal Hops are redacted already, and the Viewer's IP is never among
   * them (security.md §9). Never rejects: an IPmap that fails or times out is unavailable.
   */
  private async locateWithIpmap(trace: Trace, destinationIp: AllowedIp, signal: AbortSignal, log: FastifyBaseLogger): Promise<IpmapLookup> {
    const ips = [...new Set([destinationIp, ...trace.hops.flatMap((hop) => (hop.kind === 'responding' ? [hop.ip] : []))])];
    const started = performance.now();
    const lookup = await this.options.ipmap.locate(ips, signal);
    const durationMs = Math.round(performance.now() - started);
    logIpmapRetry(lookup, log);
    const { attempts } = lookup;
    if (lookup.ok) log.info({ phase: 'enriching', durationMs, attempts, addresses: lookup.answers.size }, 'IPmap answered');
    else log.warn({ phase: 'enriching', durationMs, attempts, err: lookup.error }, 'IPmap unavailable');
    return lookup;
  }

  /**
   * Enriches every Responding Hop and sends it again under the same index (architecture.md §3.4).
   * Only the Hop whose IP is `destinationIp` can be anycast (#49). Every Hop is checked from the
   * Reference `referenceForTrace` gives once for the Trace (#54), from the same IPmap answers.
   * Internal and Silent Hops are never enriched. Raises `ENRICHMENT_PARTIAL` if any is left Unplaced.
   * Returns that Reference, so the Delegation Path's name servers are checked from it too.
   */
  private enrich(current: () => Trace, ipmap: IpmapLookup, destinationIp: AllowedIp, record: RecordEvent, log: FastifyBaseLogger): Reference | null {
    // Each Hop's IPmap answer is read once, so the Origin check and placement see the same one.
    const answered = current().hops.flatMap((hop) => (hop.kind === 'responding' ? [{ hop, answer: ipmapAnswer(ipmap, hop.ip) }] : []));
    const reference = this.referenceForTrace(current, answered, record, log);
    const context = { reference, destinationIp, countries: this.options.countries };
    for (const { hop, answer } of answered) {
      const enriched = enrichHop(hop, this.options.geo, answer, context);
      const hops = current().hops.map((known) => (known.index === hop.index ? enriched : known));
      record({ ...current(), hops }, { event: 'hop', data: enriched });
    }
    const responding = current().hops.filter((hop) => hop.kind === 'responding');
    const unplaced = responding.filter((hop) => !hop.placement.placed).length;
    const placedBy = (source: PlacementSource) => responding.filter((hop) => hop.placement.placed && hop.placement.source === source).length;
    log.info(
      { phase: 'enriching', responding: responding.length, unplaced, placedByIpmap: placedBy('ipmap'), placedByGeolite2: placedBy('geolite2') },
      'Route enriched',
    );
    if (unplaced > 0) {
      const noun = responding.length === 1 ? 'Hop' : 'Hops';
      const message = `${unplaced} of ${responding.length} Responding ${noun} could not be placed on the globe: they have no credible city-level location.`;
      this.warn(current, 'ENRICHMENT_PARTIAL', message, record);
    }
    return reference;
  }

  /**
   * Places each name server on the Delegation Path the way a Hop is placed, checked from the Trace's
   * Reference against its reply time (#94). Only public addresses are looked up, in one IPmap batch
   * of their own; a name server IPmap finds anycast is never placed. Unplaced ones raise no Warning.
   */
  private async placeDelegationPath(
    raw: RawDelegationPath,
    reference: Reference | null,
    signal: AbortSignal,
    log: FastifyBaseLogger,
  ): Promise<DelegationPath> {
    const ips = [...new Set([...raw.referrals, raw.answer].flatMap(({ ip }) => publicAddress(ip) ?? []))];
    const lookup: IpmapLookup = ips.length === 0 ? { ok: true, answers: new Map(), attempts: 0 } : await this.options.ipmap.locate(ips, signal);
    logIpmapRetry(lookup, log);
    if (!lookup.ok) log.warn({ phase: 'enriching', attempts: lookup.attempts, err: lookup.error }, 'IPmap unavailable for the Delegation Path');
    const context = { reference, countries: this.options.countries };
    const placed = <Reply extends RawDelegationReply>(reply: Reply) =>
      enrichDelegationReply(reply, publicAddress(reply.ip), this.options.geo, lookup, context);
    return { referrals: raw.referrals.map(placed), answer: placed(raw.answer) };
  }

  /**
   * Where the Trace's Hops are checked from: the Origin's stated point, unless the Hops IPmap
   * locates show it is wrong, which raises `ORIGIN_LOCATION_DOUBTFUL` (architecture.md §3.4, #54).
   * The Origin itself is never changed. `null` when it has no point: the check is then skipped.
   */
  private referenceForTrace(
    current: () => Trace,
    answered: readonly { hop: RespondingHop; answer: IpmapAnswer }[],
    record: RecordEvent,
    log: FastifyBaseLogger,
  ): Reference | null {
    const origin = current().origin;
    const stated = origin?.location.point ?? null;
    if (origin === null || stated === null) return null;
    const evidence = answered.flatMap(({ hop, answer }): IpmapEvidence[] =>
      answer.kind === 'located' ? [{ location: answer.location, rttMinMs: hop.rtt.minMs }] : [],
    );
    const checked = referenceFor(stated, evidence);
    if (checked.doubtful) {
      const statedCity = origin.location.city ?? origin.label;
      log.info({ phase: 'enriching', radiusKm: Math.round(checked.radiusKm) }, 'Origin location doubtful');
      const message = `The Probe's stated location (${statedCity}) doesn't match its Route; Hops were checked against ${checked.city ?? 'the nearest Hop'} instead.`;
      this.warn(current, 'ORIGIN_LOCATION_DOUBTFUL', message, record);
    }
    return { point: checked.point, radiusKm: checked.radiusKm };
  }

  /**
   * The HTTP Check once it settles. One that could not be run is `failed`; one still running when
   * its own timeout or the Trace's passes is `timeout`. Never rejects. `null` only on a quiet stop.
   */
  private async settleHttpCheck(
    { httpCheck, httpCheckWarnings }: Pick<TraceRun, 'httpCheck' | 'httpCheckWarnings'>,
    signal: AbortSignal,
    httpCheckSignal: AbortSignal,
    log: FastifyBaseLogger,
  ): Promise<SettledHttpCheck | null> {
    // Read once settled, not before: the source adds a Warning as it arises.
    const settled = (check: HttpCheck): SettledHttpCheck => ({
      check,
      warnings: [...httpCheckWarnings],
      byOwnTimeout: httpCheckSignal.reason instanceof HttpCheckTimeout,
    });
    try {
      const check = await untilAborted(httpCheck, httpCheckSignal);
      if (check !== null) return settled(check);
      if (!httpCheckSignal.aborted) return null;
    } catch (error) {
      if (!httpCheckSignal.aborted) {
        log.warn({ err: error }, 'HTTP Check could not be run');
        return settled(unansweredCheck('failed'));
      }
    }
    if (signal.reason instanceof QuietStop) return null;
    return settled(unansweredCheck('timeout'));
  }

  /**
   * The Delegation Path once it settles, or `null` when there is none, it is not one, it could not
   * be measured, or `delegationPathSignal` stopped it first. Never rejects: a missing Delegation Path
   * is left out quietly for the Viewer, with one log line giving the `reason` and the Phase the
   * Trace was in (#100). An IP-literal Target has none by design, and a Trace that was cancelled,
   * shut down or already over will never show one, so neither logs. No line names a server asked
   * (security.md §9).
   */
  private async settleDelegationPath(
    delegationPath: Promise<RawDelegationPath | null>,
    signal: AbortSignal,
    delegationPathSignal: AbortSignal,
    current: () => Trace,
    log: FastifyBaseLogger,
  ): Promise<RawDelegationPath | null> {
    const leftOut = (reason: DelegationPathLeftOut) => {
      log.info({ phase: current().phase, reason }, 'Delegation Path left out');
    };
    // Stopped by a time limit, its own or the Trace's: the Trace goes on to `ready` without it.
    const stoppedBy = (): DelegationPathLeftOut | null => {
      if (delegationPathSignal.reason instanceof DelegationPathTimeout) return 'time-limit';
      if (signal.reason instanceof TraceTimeout) return 'trace-stopped';
      return null;
    };
    try {
      const path = await untilAborted(delegationPath, delegationPathSignal);
      if (path !== null || !delegationPathSignal.aborted) return path;
    } catch (error) {
      if (error instanceof UnusableDelegationPath) {
        leftOut(error.reason);
        return null;
      }
      // An abort can reject the measurement before `untilAborted` sees it: that is a stop, not a Globalping error.
      if (!delegationPathSignal.aborted) {
        log.warn({ phase: current().phase, err: error, reason: 'unavailable' }, 'Delegation Path could not be measured');
        return null;
      }
    }
    const reason = stoppedBy();
    if (reason !== null) leftOut(reason);
    return null;
  }

  /** Emits the HTTP Check, its Warnings, and `HTTP_CHECK_FAILED` if it got no response. */
  private recordHttpCheck(current: () => Trace, { check, warnings, byOwnTimeout }: SettledHttpCheck, record: RecordEvent, log: FastifyBaseLogger): void {
    const { hostname } = current().target;
    for (const { code, message } of warnings) this.warn(current, code, message, record);
    record({ ...current(), httpCheck: check }, { event: 'httpCheck', data: check });
    log.info({ phase: 'enriching', outcome: check.outcome, statusCode: check.statusCode, totalMs: check.timings.totalMs }, 'HTTP Check settled');
    if (check.outcome === 'failed') {
      this.warn(current, 'HTTP_CHECK_FAILED', `The HTTP Check of ${hostname} failed: no HTTP response came back.`, record);
    } else if (check.outcome === 'timeout') {
      const message = byOwnTimeout
        ? `The HTTP Check of ${hostname} took longer than ${this.options.httpCheckTimeoutMs / 1000} s.`
        : `The HTTP Check of ${hostname} was stopped with the Trace before a response came back.`;
      this.warn(current, 'HTTP_CHECK_FAILED', message, record);
    }
  }

  /** Adds a Warning to the Trace and emits it. */
  private warn(current: () => Trace, code: WarningCode, message: string, record: RecordEvent): void {
    const warning: Warning = { code, message, at: this.options.now().toISOString() };
    record({ ...current(), warnings: [...current().warnings, warning] }, { event: 'warning', data: warning });
  }

  /** The Destination of an IP-literal Target as it is, or of any other Target from DNS. */
  private async findDestination(
    hostname: string,
    lookup: DestinationLookup,
    signal: AbortSignal,
  ): Promise<FoundDestination> {
    if (lookup.by === 'ipLiteral') {
      return { ok: true, destinationIp: lookup.destinationIp, dns: null, allowedCount: 1 };
    }
    const outcome = await this.options.dns.resolve(hostname, signal);
    if (!outcome.ok) return outcome;
    return { ok: true, destinationIp: outcome.dns.destinationIp, dns: outcome.dns, allowedCount: outcome.allowedCount };
  }

  /** The Trace in its final Phase, stamped with when it finished and when it expires. */
  private finish(trace: Trace, phase: Extract<Phase, 'ready' | 'failed'>): { finished: Trace; at: string } {
    const finishedAt = this.options.now();
    const at = finishedAt.toISOString();
    const expiresAt = new Date(finishedAt.getTime() + this.options.traceTtlMs).toISOString();
    return { finished: { ...trace, phase, finishedAt: at, expiresAt }, at };
  }

  private fail(
    trace: Trace,
    code: FailureCode,
    record: RecordEvent,
    log: FastifyBaseLogger,
  ): void {
    const message = failureMessage(code, trace, this.options.traceTimeoutMs);
    const { finished: base, at } = this.finish(trace, 'failed');
    const finished = { ...base, failure: { code, message } };
    record(finished, { event: 'phase', data: { phase: 'failed', at } });
    record(finished, { event: 'failed', data: { code, message, at } });
    log.info({ phase: 'failed', code }, 'Trace failed');
  }
}
