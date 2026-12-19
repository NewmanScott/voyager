import { z } from 'zod';

/** ISO-8601 UTC timestamp (api.md). */
/** An ISO 8601 UTC instant. */
export const Timestamp = z.iso.datetime();

/** The stage a Trace is in (GLOSSARY: Phase). */
export const Phase = z.enum(['resolving', 'tracing', 'enriching', 'ready', 'failed']);
export type Phase = z.infer<typeof Phase>;

/** Codes reported as a `failed` event, after the `202` (api.md §5). */
export const FailureCode = z.enum([
  'DNS_NO_RESULT',
  'DNS_FAILURE',
  'NO_IPV4',
  'BLOCKED_DESTINATION',
  'TRACE_SOURCE_UNAVAILABLE',
  'TRACE_TIMEOUT',
  'INTERNAL',
]);
export type FailureCode = z.infer<typeof FailureCode>;

/**
 * An ISO 3166-1 alpha-2 country code, such as `DE`. Branded: only a value that has been parsed has
 * this type, so a raw string can't be passed where a checked country is needed.
 */
export const CountryCode = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .brand<'CountryCode'>();
export type CountryCode = z.infer<typeof CountryCode>;

/** Non-fatal problems recorded on a Trace (api.md §4). */
export const WarningCode = z.enum([
  'DESTINATION_NOT_REACHED',
  'HTTP_CHECK_FAILED',
  'ENRICHMENT_PARTIAL',
  'PROBE_LOCATION_FALLBACK',
  'MULTIPLE_DESTINATIONS',
  'HOST_OVERRIDE_UNSUPPORTED',
  'TRACE_TRUNCATED',
  'IPMAP_UNAVAILABLE',
  'ORIGIN_LOCATION_DOUBTFUL',
]);
export type WarningCode = z.infer<typeof WarningCode>;

export const Warning = z.object({ code: WarningCode, message: z.string(), at: Timestamp });
export type Warning = z.infer<typeof Warning>;

export const TraceFailure = z.object({ code: FailureCode, message: z.string() });
export type TraceFailure = z.infer<typeof TraceFailure>;

export const DnsRecord = z.object({
  type: z.enum(['A', 'AAAA', 'CNAME']),
  value: z.string(),
  ttl: z.number().int().nonnegative().nullable(),
});
export type DnsRecord = z.infer<typeof DnsRecord>;

export const DnsResult = z.object({
  /** Who resolved the records, e.g. "Voyager API (us-east)". */
  resolver: z.string(),
  records: z.array(DnsRecord),
  /** The A record picked as the Destination: the IP that is traced. */
  destinationIp: z.string(),
  durationMs: z.number().nonnegative(),
});
export type DnsResult = z.infer<typeof DnsResult>;

export const GeoPoint = z.object({ lat: z.number(), lng: z.number() });
export type GeoPoint = z.infer<typeof GeoPoint>;

export const NetworkInfo = z.object({
  asn: z.number().int().nullable(),
  organisation: z.string().nullable(),
});
export type NetworkInfo = z.infer<typeof NetworkInfo>;

export const GeoLocation = z.object({
  city: z.string().nullable(),
  /** ISO 3166-1 alpha-2. */
  country: z.string().nullable(),
  point: GeoPoint.nullable(),
  accuracyRadiusKm: z.number().nullable(),
});
export type GeoLocation = z.infer<typeof GeoLocation>;

/** The single IPv4 address a Trace is run against. */
export const Destination = z.object({
  ip: z.string(),
  network: NetworkInfo,
  location: GeoLocation,
  /** Announced from many places at once (GLOSSARY: Anycast), so it has no one location. */
  anycast: z.boolean(),
});
export type Destination = z.infer<typeof Destination>;

export const Origin = z.object({
  kind: z.enum(['probe', 'server']),
  label: z.string(),
  network: NetworkInfo,
  location: GeoLocation,
});
export type Origin = z.infer<typeof Origin>;

export const Rtt = z.object({
  minMs: z.number(),
  avgMs: z.number(),
  maxMs: z.number(),
  samples: z.number().int(),
});
export type Rtt = z.infer<typeof Rtt>;

/**
 * Where a Placed Hop's location came from (architecture.md §3.4): RIPE IPmap, the city code in its
 * hostname, or GeoLite2 City.
 */
export const PlacementSource = z.enum(['ipmap', 'hostname', 'geolite2']);
export type PlacementSource = z.infer<typeof PlacementSource>;

export const Placement = z.discriminatedUnion('placed', [
  z.object({ placed: z.literal(true), source: PlacementSource }),
  z.object({
    placed: z.literal(false),
    reason: z.enum(['pending', 'no-location', 'country-only', 'implausible', 'anycast']),
  }),
]);
export type Placement = z.infer<typeof Placement>;

const HopBase = { index: z.number().int().min(1), enriched: z.boolean() };

export const RespondingHop = z.object({
  ...HopBase,
  kind: z.literal('responding'),
  ip: z.string(),
  hostname: z.string().nullable(),
  rtt: Rtt,
  lossPercent: z.number().nullable(),
  network: NetworkInfo,
  location: GeoLocation,
  placement: Placement,
});
export const SilentHop = z.object({
  ...HopBase,
  kind: z.literal('silent'),
  lossPercent: z.number().nullable(),
});
/** The address is redacted on the server and never sent. */
export const InternalHop = z.object({ ...HopBase, kind: z.literal('internal'), rtt: Rtt.nullable() });
export const Hop = z.discriminatedUnion('kind', [RespondingHop, SilentHop, InternalHop]);
export type Hop = z.infer<typeof Hop>;

export const HttpCheck = z.object({
  outcome: z.enum(['ok', 'failed', 'timeout']),
  statusCode: z.number().int().nullable(),
  redirectLocation: z.string().nullable(),
  timings: z.object({
    totalMs: z.number().nullable(),
    dnsMs: z.number().nullable(),
    tcpMs: z.number().nullable(),
    tlsMs: z.number().nullable(),
    firstByteMs: z.number().nullable(),
    downloadMs: z.number().nullable(),
  }),
  protocol: z.string().nullable(),
});
export type HttpCheck = z.infer<typeof HttpCheck>;

export const TraceSummary = z.object({
  hopCount: z.object({
    total: z.number().int(),
    responding: z.number().int(),
    silent: z.number().int(),
    internal: z.number().int(),
    placed: z.number().int(),
  }),
  destinationReached: z.boolean(),
  totalRttMs: z.number().nullable(),
});
export type TraceSummary = z.infer<typeof TraceSummary>;

export const Target = z.object({
  url: z.string(),
  hostname: z.string(),
  scheme: z.enum(['http', 'https']),
});
export type Target = z.infer<typeof Target>;

/** Which Trace Source discovers a Route. `fake` plays back recorded fixtures, for offline work (ADR-0002). */
export const TraceSourceKind = z.enum(['globalping', 'local', 'fake']);
export type TraceSourceKind = z.infer<typeof TraceSourceKind>;

/**
 * One name server's reply on the Delegation Path, a Referral or the Answer: the zone it speaks
 * for, its name, its address and how long it took to reply to the Probe, then where it is and
 * whether it is drawn there. `zone` keeps DNS's trailing dot (`.`, `com.`, `example.com.`).
 */
export const DelegationReply = z.object({
  zone: z.string(),
  server: z.string(),
  /** `null` when the Probe's output did not show the address it asked. */
  ip: z.string().nullable(),
  timeMs: z.number().nonnegative(),
  /**
   * Placed like a Hop, from its address and its reply time (architecture.md §3.4); never pending.
   * One with no public address has no location, and one RIPE IPmap finds anycast is never placed.
   */
  location: GeoLocation,
  placement: Placement,
});
export type DelegationReply = z.infer<typeof DelegationReply>;

/**
 * The Delegation Path of the Target's hostname, measured by the Probe: each Referral from the
 * root down, then the Answer. When the Answer is an alias, `alias` names the name it points to;
 * that name's own servers are not followed.
 */
export const DelegationPath = z.object({
  referrals: z.array(DelegationReply),
  answer: DelegationReply.extend({ alias: z.string().nullable() }),
});
export type DelegationPath = z.infer<typeof DelegationPath>;

/** A Trace snapshot (api.md §3). */
export const Trace = z.object({
  id: z.uuid(),
  target: Target,
  phase: Phase,
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
  /** Set once the Trace has finished. */
  expiresAt: Timestamp.nullable(),
  /** The Trace Source that discovered the Route; `null` until one has run. `fake` plays back recordings. */
  source: TraceSourceKind.nullable(),
  dns: DnsResult.nullable(),
  /** `null` for an IP-literal Target, until it has been measured, or when it could not be. */
  delegationPath: DelegationPath.nullable(),
  destination: Destination.nullable(),
  origin: Origin.nullable(),
  /** TTL order, index 1..n. */
  hops: z.array(Hop),
  httpCheck: HttpCheck.nullable(),
  summary: TraceSummary.nullable(),
  warnings: z.array(Warning),
  failure: TraceFailure.nullable(),
});
export type Trace = z.infer<typeof Trace>;

/** `POST /traces` request body. */
export const CreateTraceRequest = z.object({ url: z.string() });
export type CreateTraceRequest = z.infer<typeof CreateTraceRequest>;

/** `POST /traces` 202 body. */
export const CreateTraceResponse = z.object({
  traceId: z.uuid(),
  phase: Phase,
  links: z.object({ self: z.string(), events: z.string() }),
});
export type CreateTraceResponse = z.infer<typeof CreateTraceResponse>;
