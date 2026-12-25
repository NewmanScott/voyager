# API contract

- **Base path:** `/api/v1`. The OpenAPI 3.1 document is generated from the Zod schemas in `packages/contracts` and served as JSON at `GET /api/docs`, outside the base path and with no UI page. A test fails if a route registered under the base path is missing from it.
- **Content type:** `application/json`. Errors use `application/problem+json` ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)).
- **Time and units:** timestamps are ISO-8601 UTC strings, and durations are milliseconds (`number`).

## 1. Endpoints

### `POST /traces`

Starts a Trace.

```json
// request
{ "url": "https://example.com/path" }
```

```json
// 202 Accepted
{
  "traceId": "4f3c…-uuidv4",
  "phase": "resolving",
  "links": {
    "self": "/api/v1/traces/4f3c…",
    "events": "/api/v1/traces/4f3c…/events"
  }
}
```

- Response headers: `Location: /api/v1/traces/{id}`.
- Errors: `400` (URL rules), `413` (`PAYLOAD_TOO_LARGE`, a body over `BODY_LIMIT_BYTES`), `422` (`BLOCKED_DESTINATION`, found before any DNS when the URL is an IP literal), `429` (`CONCURRENT_TRACE`, `RATE_LIMITED`, `CAPACITY_EXCEEDED`, checked in that order, with `Retry-After`: [security.md](./security.md) §7). A refused request does not count against any limit.
- Problems found after DNS (for example, every resolved IP is blocked) are reported as a `failed` event, not as an HTTP error.

### `GET /traces/{id}`

Returns a `Trace` snapshot (§3). `404` `TRACE_NOT_FOUND` if the Trace never existed or has expired.

### `GET /traces/{id}/events`

`text/event-stream`. It first replays every past event, then streams live ones, and closes after `completed` or `failed`. A `: heartbeat` comment is sent every 15 s. Each event has `id: <sequence>` so the browser can reconnect with `Last-Event-ID`.

One IP may hold 3 open streams (`LIMIT_STREAMS_PER_IP`); another gets `429` `RATE_LIMITED`, with no `Retry-After`: it may open one as soon as one of its own closes.

### `DELETE /traces/{id}`

Cancels a running Trace and frees its concurrency slot at once. Returns `204`. The Trace stops quietly, as on shutdown: no further event is sent, its open streams are closed, and it is forgotten at once (`GET` then answers `404`). On a Trace that has already finished, it deletes the Trace early and still returns `204`. Returns `404` if the Trace is unknown. Anyone holding the Trace ID may cancel it; the caller's IP is not checked.

### `GET /health`

`200 { "status": "ok", "version": "<git sha>" }`. Reveals nothing about internals.

## 2. SSE events

Each event's `data` is JSON checked against the schemas in `packages/contracts`.

| `event` | `data` | When |
|---|---|---|
| `phase` | `{ phase: Phase, at }` | Every change of Phase |
| `dns` | `DnsResult` | End of `resolving` |
| `origin` | `Origin` | The Trace Source has chosen its Origin |
| `hop` | `Hop` | A Hop is discovered (unenriched), and again when it is enriched (same `index`: replace it) |
| `delegationPath` | `DelegationPath` | The Delegation Path settles, during `enriching` and just before `httpCheck`, within `DELEGATION_PATH_TIMEOUT_MS` of `tracing`; never sent when there is none |
| `httpCheck` | `HttpCheck` | The HTTP Check settles |
| `warning` | `Warning` | A Warning is added |
| `completed` | `Trace` (full) | Reached `ready` |
| `failed` | `{ code: FailureCode, message, at }` | Reached `failed` |

## 3. Data models

These are written as TypeScript for readability. The source of truth is the Zod schemas in `packages/contracts`.

```ts
type Phase = 'resolving' | 'tracing' | 'enriching' | 'ready' | 'failed';
type GeoPoint = { lat: number; lng: number };

interface Trace {
  id: string;
  target: { url: string; hostname: string; scheme: 'http' | 'https' };
  phase: Phase;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;           // set once finished
  source: 'globalping' | 'local' | 'fake' | null; // null until a Trace Source has run; fake plays back recordings
  dns: DnsResult | null;
  delegationPath: DelegationPath | null; // null for an IP-literal Target, or when the Probe measured none in time
  destination: Destination | null;
  origin: Origin | null;
  hops: Hop[];                        // TTL order, index 1..n
  httpCheck: HttpCheck | null;
  summary: TraceSummary | null;       // set at ready
  warnings: Warning[];
  failure: { code: FailureCode; message: string } | null;
}

interface DnsResult {
  resolver: string;                   // e.g. "Voyager API (us-east)"
  records: Array<{ type: 'A' | 'AAAA' | 'CNAME'; value: string; ttl: number | null }>;
  destinationIp: string;              // the A record picked as the Destination (the traced IP)
  durationMs: number;
}

// How the Target's hostname is found, measured by the Probe (GLOSSARY: Delegation Path).
// It explains the lookup; the Destination still comes from `dns`. `ready` waits for it, but
// never past its own time limit (DELEGATION_PATH_TIMEOUT_MS, from `tracing`) or the Trace's:
// a Delegation Path still running then is left out. The HTTP Check's time limit doesn't stop it.
interface DelegationPath {
  referrals: DelegationReply[];       // from the root down
  answer: DelegationReply & { alias: string | null }; // alias: the CNAME target; its own servers are not followed
}

// One name server's reply: a Referral, or the Answer.
interface DelegationReply {
  zone: string;                       // with DNS's trailing dot: ".", "com.", "example.com."
  server: string;                     // the name server asked, e.g. "l.root-servers.net"
  ip: string | null;                  // null when the Probe's output did not show it
  timeMs: number;                     // how long that server took to reply to the Probe
  location: GeoLocation;              // as a Hop's (#94); all null when `ip` is null or not public
  placement: Placement;               // as a Hop's; `anycast` when RIPE IPmap finds it so, never placed then
}

interface Destination {
  ip: string;                         // the traced IPv4 address
  network: NetworkInfo;
  location: GeoLocation;
  anycast: boolean;                   // RIPE IPmap finds it anycast: shown as "served from many locations"
}

interface Origin {
  kind: 'probe' | 'server';
  label: string;                      // "Globalping probe, Frankfurt, DE"
  network: NetworkInfo;
  location: GeoLocation;
}

interface NetworkInfo { asn: number | null; organisation: string | null }

interface GeoLocation {
  city: string | null;
  country: string | null;             // ISO 3166-1 alpha-2
  point: GeoPoint | null;
  accuracyRadiusKm: number | null;
}

interface Rtt { minMs: number; avgMs: number; maxMs: number; samples: number }

type Hop = RespondingHop | SilentHop | InternalHop;

interface HopBase { index: number; enriched: boolean }

interface RespondingHop extends HopBase {
  kind: 'responding';
  ip: string;
  hostname: string | null;            // reverse DNS, as reported by the Trace Source
  rtt: Rtt;
  lossPercent: number | null;         // mtr only
  network: NetworkInfo;               // empty until enriched
  location: GeoLocation;              // empty until enriched
  placement: Placement;
}

interface SilentHop extends HopBase { kind: 'silent'; lossPercent: number | null }

interface InternalHop extends HopBase {
  kind: 'internal';                   // the address is redacted on the server, never sent
  rtt: Rtt | null;
}

type Placement =
  | { placed: true; source: 'ipmap' | 'hostname' | 'geolite2' }   // the source whose location was used (architecture.md §3.4)
  | { placed: false; reason: 'pending' | 'no-location' | 'country-only' | 'implausible' | 'anycast' };

interface HttpCheck {
  outcome: 'ok' | 'failed' | 'timeout';
  statusCode: number | null;
  redirectLocation: string | null;    // shown, not followed (OQ-1)
  timings: {
    totalMs: number | null; dnsMs: number | null; tcpMs: number | null;
    tlsMs: number | null; firstByteMs: number | null; downloadMs: number | null;
  };
  protocol: string | null;            // e.g. "HTTP/2"
}

interface TraceSummary {
  hopCount: { total: number; responding: number; silent: number; internal: number; placed: number };
  destinationReached: boolean;        // the last Responding Hop's ip === destination.ip
  totalRttMs: number | null;          // avg RTT of the last Responding Hop
}

interface Warning { code: WarningCode; message: string; at: string }
```

## 4. Warning codes

| Code | Meaning |
|---|---|
| `DESTINATION_NOT_REACHED` | The Route ended before the Destination answered. Common, because many hosts filter traceroute. |
| `HTTP_CHECK_FAILED` | The HTTP Check got a connection or TLS error, timed out (`HTTP_CHECK_TIMEOUT_MS`), or the Trace Source could not run it. The Trace is still `ready`, with an `httpCheck` whose outcome is `failed` or `timeout`. |
| `ENRICHMENT_PARTIAL` | Some Responding Hops couldn't be located: at least one is Unplaced (`no-location`, `country-only`, `implausible` or `anycast`). |
| `ORIGIN_LOCATION_DOUBTFUL` | Most of the Hops RIPE IPmap places with latency evidence are too far from the Probe's stated location for their RTT, so the Hops were checked against the lowest-RTT one's location instead ([architecture.md §3.4](./architecture.md)). The Origin still shows the stated location. |
| `IPMAP_UNAVAILABLE` | RIPE IPmap failed or timed out, so every Hop was placed from its hostname and GeoLite2 alone. Not raised when IPmap is switched off (`IPMAP_ENABLED=false`). |
| `PROBE_LOCATION_FALLBACK` | The Viewer's country (from GeoLite2 City) is unknown or has no Probe; `DEFAULT_PROBE_LOCATION` was used instead. |
| `MULTIPLE_DESTINATIONS` | DNS returned several usable IPv4 addresses; only one was traced. |
| `HOST_OVERRIDE_UNSUPPORTED` | The HTTP Check had to let the Probe resolve the hostname itself, so it may have hit a different IP. |
| `TRACE_TRUNCATED` | The Trace stopped at the timeout, at `MAX_HOPS`, or because the Trace Source failed after the first Hop, before finishing. |

## 5. Failure codes

### Reported as HTTP problems

| Code | Status | Meaning |
|---|---|---|
| `INVALID_URL` | 400 | The URL couldn't be parsed, is too long, or its hostname is refused (single-label, IPv6 literal, or a rejected name: [security.md](./security.md) §3) |
| `UNSUPPORTED_SCHEME` | 400 | Not http or https |
| `PORT_NOT_ALLOWED` | 400 | Not the default port for the scheme |
| `CREDENTIALS_NOT_ALLOWED` | 400 | The URL contains `user:pass@` |
| `BLOCKED_DESTINATION` | 422 | IP-literal URL in a blocked range |
| `RATE_LIMITED` | 429 | Per-IP limit reached: Traces per minute or hour, or open event streams |
| `CONCURRENT_TRACE` | 429 | A Trace is already running for this IP; cancel it first |
| `CAPACITY_EXCEEDED` | 429 | App-wide hourly cap reached, or every Trace in memory is still running |
| `TRACE_NOT_FOUND` | 404 | Unknown or expired Trace |
| `BAD_REQUEST` | 400 | Malformed request (e.g. a body that isn't valid JSON) that no specific code describes |
| `NOT_FOUND` | 404 | Unknown route |
| `PAYLOAD_TOO_LARGE` | 413 | Request body over the size limit |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Request content type the API doesn't accept |
| `CLIENT_ERROR` | the error's 4xx status | Any other client error the framework rejects; the status is kept |
| `INTERNAL` | 500 | Unexpected error; no details exposed |

### Reported as a `failed` event

| Code | Meaning |
|---|---|
| `DNS_NO_RESULT` | NXDOMAIN, or no records |
| `DNS_FAILURE` | The resolver errored or timed out |
| `NO_IPV4` | Only AAAA records (IPv6 is out of MVP scope) |
| `BLOCKED_DESTINATION` | Every resolved IPv4 address is blocked |
| `TRACE_SOURCE_UNAVAILABLE` | Globalping error, quota reached, or no Probe available, before any Hop arrived (after one, the Trace is `ready` with `TRACE_TRUNCATED`) |
| `TRACE_TIMEOUT` | No Hop arrived before `TRACE_TIMEOUT_MS` |
| `INTERNAL` | Unexpected error; no details exposed |

### Problem body

```json
{
  "type": "https://voyager/errors/port-not-allowed",
  "title": "Port not allowed",
  "status": 400,
  "code": "PORT_NOT_ALLOWED",
  "detail": "Only the default port for http or https can be traced."
}
```
