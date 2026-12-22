import type { CountryCode, FailureCode, Hop, HttpCheck, Origin, RawDelegationPath, RawHop, TraceSourceKind, WarningCode } from '@voyager/contracts';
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
  /** The hostname whose Delegation Path the Probe measures; `null` for an IP-literal Target, which has none. */
  delegationHostname: string | null;
  /** Where the Probe should be. `null` when unknown. */
  viewerCountry: CountryCode | null;
  signal: AbortSignal;
  /**
   * Stops the HTTP Check only: aborts with `signal`, when the HTTP Check's own timeout
   * (`HTTP_CHECK_TIMEOUT_MS`) passes, or once the Trace no longer needs it.
   */
  httpCheckSignal: AbortSignal;
  /**
   * Stops the Delegation Path only: aborts with `signal`, when its own time limit
   * (`DELEGATION_PATH_TIMEOUT_MS`) passes, or once the Trace no longer needs it (#100).
   */
  delegationPathSignal: AbortSignal;
}

/** A Warning a Trace Source raises about its own run, such as `PROBE_LOCATION_FALLBACK`. */
export interface SourceWarning {
  code: WarningCode;
  message: string;
}

/** The Origin a Trace Source measures from, and any Warning about how it was chosen. */
export interface OriginChoice {
  origin: Origin;
  warnings: SourceWarning[];
}

/** The timings of an HTTP Check that measured none. */
const NO_TIMINGS: HttpCheck['timings'] = { totalMs: null, dnsMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null };

/** An HTTP Check that got no response: it failed, or ran out of time. Any timings measured before that are kept. */
export function unansweredCheck(outcome: 'failed' | 'timeout', timings: HttpCheck['timings'] = NO_TIMINGS): HttpCheck {
  return { outcome, statusCode: null, redirectLocation: null, timings, protocol: null };
}

/** One measurement in progress. Each part settles on its own; all stop when the signal aborts. */
export interface TraceRun {
  origin: Promise<OriginChoice>;
  /** In TTL order. May arrive all at once. */
  hops: AsyncIterable<RawHop>;
  /**
   * Runs alongside the Route and settles on its own. Rejects when the HTTP Check could not be run;
   * `null` when this source runs none.
   */
  httpCheck: Promise<HttpCheck | null>;
  /**
   * Warnings about how the HTTP Check was run, such as `HOST_OVERRIDE_UNSUPPORTED`, added as they
   * arise. They hold whatever the HTTP Check's outcome, even if it fails or is stopped.
   */
  httpCheckWarnings: readonly SourceWarning[];
  /**
   * The Delegation Path of `delegationHostname`, measured alongside the Route; stops with
   * `delegationPathSignal`. `null` when there is no hostname or this source measures none. Rejects
   * with `UnusableDelegationPath` when the measurement gave no Delegation Path, and with any other
   * error when it could not be measured.
   */
  delegationPath: Promise<RawDelegationPath | null>;
}

/** Discovers the Hops of a Trace. One is chosen by configuration; there is never a fallback (ADR-0002). */
export interface TraceSource {
  readonly kind: TraceSourceKind;
  start(request: TraceSourceRequest): TraceRun;
}

/** Why a measured Delegation Path could not be read as one (#100). Logged, never shown to the Viewer. */
export type UnusableDelegationPathReason =
  /** The measurement ended without finishing, as when the Probe went offline. */
  | 'not-finished'
  /** A reply named no NS zone for the next one to speak for. */
  | 'no-zone'
  /** Fewer than a Referral and an Answer came back. */
  | 'too-few-replies'
  /** The last reply has no A or CNAME record for the hostname. */
  | 'no-answer';

/**
 * The Delegation Path measurement finished but is not a Delegation Path. Its message never names a
 * server asked: that would show where the Probe is (security.md §9).
 */
export class UnusableDelegationPath extends Error {
  override readonly name = 'UnusableDelegationPath';
  constructor(readonly reason: UnusableDelegationPathReason) {
    super(`The Delegation Path measurement gave no Delegation Path (${reason}).`);
  }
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

/**
 * A name server's address, if the API may look it up: `null` when there is none or it is not public,
 * so only public addresses go to RIPE IPmap and GeoLite2 (security.md §9).
 */
export function publicAddress(ip: string | null): string | null {
  return ip !== null && classify(ip).allowed ? ip : null;
}
