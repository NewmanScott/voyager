import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type {
  Destination,
  DnsResult,
  FailureCode,
  Phase,
  Target,
  TargetProblemCode,
  Trace,
  TraceEvent,
  Warning,
} from '@voyager/contracts';
import type { Dns, DnsFailureCode } from '../dns/dns.js';
import type { EventListener, TraceStore } from '../store/store.js';
import { parseTarget, type AllowedIp, type DestinationLookup } from '../target/target.js';

/** An event in a Trace's log with its SSE `id`; `http/` formats these without importing `store/`. */
export type { StoredEvent } from '../store/store.js';

export interface TracesOptions {
  store: TraceStore;
  dns: Dns;
  now: () => Date;
  /** Every Trace is aborted after this long (`TRACE_TIMEOUT_MS`). */
  traceTimeoutMs: number;
  /** A finished Trace is kept this long (`TRACE_TTL_SECONDS`). */
  traceTtlMs: number;
  log: FastifyBaseLogger;
  /** The API's own public hostname, refused as a Target (security.md §3.7). `null` if unknown. */
  apiHostname: string | null;
}

/** A started Trace, or why the submitted URL was refused before any Trace started. */
export type CreateOutcome =
  | { ok: true; trace: Trace }
  | { ok: false; code: TargetProblemCode; message: string };

/** The Destination and how it was found: `dns` is `null` for an IP-literal Target. */
type FoundDestination =
  | { ok: true; destinationIp: AllowedIp; dns: DnsResult | null; allowedCount: number }
  | { ok: false; code: DnsFailureCode };

/** The abort reason when a Trace runs past `TRACE_TIMEOUT_MS`. */
class TraceTimeout extends Error {
  override readonly name = 'TraceTimeout';
}

/** The abort reason when the API shuts down: the Trace stops quietly. */
class Shutdown extends Error {
  override readonly name = 'Shutdown';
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
    destination: null,
    origin: null,
    hops: [],
    httpCheck: null,
    summary: null,
    warnings: [],
    failure: null,
  };
}

/** The Destination before enrichment: only its IP is known. */
function unenrichedDestination(destinationIp: AllowedIp): Destination {
  return {
    ip: destinationIp,
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
  };
}

/**
 * Creates Traces and runs each through its Phases (architecture.md §3.3), recording every change
 * in the store as an event. There is no Trace Source yet, so a Trace is `ready` once its Destination is known.
 */
export class Traces {
  private readonly running = new Map<string, { controller: AbortController; done: Promise<void> }>();

  constructor(private readonly options: TracesOptions) {}

  /**
   * Parses the URL a Viewer submitted and, if every URL rule and the IP policy allow it, starts a
   * Trace of it. Returns the first snapshot (`resolving`), or the code it was refused with.
   */
  create(url: string): CreateOutcome {
    const parsed = parseTarget(url, { apiHostname: this.options.apiHostname });
    if (!parsed.ok) return parsed;
    return { ok: true, trace: this.start(parsed.target, parsed.lookup) };
  }

  /** Starts a Trace of `target`, whose Destination is found as `lookup` says. */
  private start(target: Target, lookup: DestinationLookup): Trace {
    const { store, now, traceTimeoutMs } = this.options;
    const at = now().toISOString();
    const trace = newTrace(randomUUID(), target, at);
    store.create(trace);
    store.record(trace.id, trace, { event: 'phase', data: { phase: 'resolving', at } });

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new TraceTimeout());
    }, traceTimeoutMs);
    const done = this.run(trace, lookup, controller.signal)
      .catch((error: unknown) => {
        // Handled here, at creation, so a crash never becomes an unhandled rejection.
        this.options.log.error({ err: error, traceId: trace.id }, 'Trace run crashed');
      })
      .finally(() => {
        clearTimeout(timer);
        this.running.delete(trace.id);
      });
    this.running.set(trace.id, { controller, done });
    return trace;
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
    for (const { controller } of running) controller.abort(new Shutdown());
    await Promise.all(running.map(({ done }) => done));
  }

  private async run(initial: Trace, lookup: DestinationLookup, signal: AbortSignal): Promise<void> {
    const log = this.options.log.child({ traceId: initial.id, hostname: initial.target.hostname });
    let trace = initial;
    const record = (next: Trace, event: TraceEvent) => {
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
      // No Trace Source yet (#18): the Trace is complete once its Destination is known.
      const { finished, at } = this.finish(trace, 'ready');
      record(finished, { event: 'phase', data: { phase: 'ready', at } });
      record(finished, { event: 'completed', data: finished });
      log.info({ phase: 'ready' }, 'Trace ready');
    } catch (error) {
      if (signal.reason instanceof TraceTimeout) {
        this.fail(trace, 'TRACE_TIMEOUT', record, log);
      } else if (signal.reason instanceof Shutdown) {
        log.info('Trace stopped by shutdown');
      } else {
        // A bug, not a resolver answer (dns turns those into codes): logged, never exposed.
        log.error({ err: error }, 'Trace crashed');
        this.fail(trace, 'INTERNAL', record, log);
      }
    } finally {
      // A Trace stopped by shutdown never finished: forget it now.
      const expiresAt = trace.expiresAt === null ? this.options.now() : new Date(trace.expiresAt);
      this.options.store.expireAt(trace.id, expiresAt);
    }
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
    record: (next: Trace, event: TraceEvent) => void,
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
