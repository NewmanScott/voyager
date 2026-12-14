import type { FailureCode, Hop, HttpCheck, Origin, RawHop, TraceSourceKind } from '@voyager/contracts';
import { classify, type AllowedIp } from '../ip-policy/ip-policy.js';

/** What a Trace Source needs to measure one Trace (architecture.md §3.2). */
export interface TraceSourceRequest {
  /** Already approved by ip-policy. A Trace Source never resolves the hostname itself. */
  destinationIp: AllowedIp;
  /** For the HTTP Check's Host header and SNI. */
  hostname: string;
  scheme: 'http' | 'https';
  /** The Target's path and query. */
  path: string;
  viewerCountry: string | null;
  signal: AbortSignal;
}

/** One measurement in progress. Each part settles on its own; all stop when the signal aborts. */
export interface TraceRun {
  origin: Promise<Origin>;
  /** In TTL order. May arrive all at once. */
  hops: AsyncIterable<RawHop>;
  httpCheck: Promise<HttpCheck>;
}

/** Discovers the Hops of a Trace. One is chosen by configuration; there is never a fallback (ADR-0002). */
export interface TraceSource {
  readonly kind: TraceSourceKind;
  start(request: TraceSourceRequest): TraceRun;
}

/** The configured Trace Source can't measure this Trace: it fails with `TRACE_SOURCE_UNAVAILABLE`. */
export class TraceSourceUnavailable extends Error {
  override readonly name = 'TraceSourceUnavailable';
  readonly code: FailureCode = 'TRACE_SOURCE_UNAVAILABLE';
}

/**
 * The Hop the API may emit for `raw`, unenriched. A Responding address in a blocked range becomes
 * an Internal Hop with only its latency, so the address never leaves the server (security.md §8).
 */
export function toHop(raw: RawHop): Hop {
  if (raw.kind === 'silent') return { index: raw.index, kind: 'silent', enriched: false, lossPercent: raw.lossPercent };
  if (!classify(raw.ip).allowed) return { index: raw.index, kind: 'internal', enriched: false, rtt: raw.rtt };
  return {
    index: raw.index,
    kind: 'responding',
    enriched: false,
    ip: raw.ip,
    hostname: raw.hostname,
    rtt: raw.rtt,
    lossPercent: raw.lossPercent,
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'pending' },
  };
}
