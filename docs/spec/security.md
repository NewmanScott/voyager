# Security requirements

## 1. Threat model

The API is public and unauthenticated. Any client can make it perform network actions against a hostname the client chooses. The assets to protect are:

- **Render's internal network and Voyager's infrastructure**, from SSRF (the server being tricked into connecting somewhere it shouldn't) and from information leaks.
- **Third parties**, so Voyager can't be used to scan or flood them.
- **The free quotas** (Globalping tests, Render hours and bandwidth), from exhaustion.
- **Viewers' privacy.**

| Threat | Mitigation |
|---|---|
| SSRF to private or metadata addresses | URL rules + IP policy before any action; IP-literal hand-off; pinned connections (§3–§5) |
| DNS rebinding (the hostname first resolves to a public IP, then to a private one) | Resolve once; act only on the checked IP; never resolve again before connecting (§4) |
| Unsafe redirects | Globalping path: redirects are not followed. Local path: each hop is checked again (§5) |
| Port scanning through the HTTP Check | Default ports only (§3) |
| Command injection | No shell; `execFile` with a checked IP as the only variable argument (§6) |
| Quota exhaustion and abuse | Per-IP, concurrency and app-wide limits; timeouts (§7) |
| Revealing infrastructure | Internal Hops redacted; generic 500s; minimal `/health` (§8) |
| Privacy | No storage; IPs hashed in logs; the Viewer's location never asked for and their country never logged; only a Route's addresses go to RIPE IPmap (§9) |

## 2. Principles

- Validate at the edge, and validate again at every point of action.
- The only value that crosses into a network action is an **IP that has passed the policy check**, never a hostname that could resolve differently next time.
- Fail closed: if an IP can't be classified, it is blocked.

## 3. URL rules (`target/`)

1. Length ≤ 2048. Parse with WHATWG `URL`. If there's no scheme, add `https://` first.
2. Scheme ∈ {`http`, `https`}.
3. The port must be empty or the default for the scheme (80 or 443).
4. `username` and `password` must be empty.
5. Hostname: international names are converted to punycode by `URL`. It must be a valid name, or an IPv4 literal. IPv6 literals are rejected in the MVP. Single-label names (`localhost`, `intranet`) are rejected.
6. The fragment is dropped, and the path and query are kept for the HTTP Check.
7. Rejected outright: `*.localhost`, `*.local`, `*.internal`, `*.onrender.com` (other Render services), and the API's own hostname (`API_HOSTNAME`, else Render's `RENDER_EXTERNAL_HOSTNAME`). Each suffix also covers the bare name, and a trailing dot is ignored.

Rules 1–7 live in `packages/contracts` (`checkTargetUrl`), so the browser's pre-check and the API run the same code; the API is the authority. A failure of rule 5 or 7 is `INVALID_URL`. An IPv4-literal hostname then goes straight to the IP policy (§4): blocked is a `422 BLOCKED_DESTINATION` before any DNS, allowed makes it the Destination and DNS is skipped.

## 4. IP policy (`ip-policy/`) and DNS

A pure function `classify(ip) → { allowed: true } | { allowed: false, range }`, built on `ipaddr.js` range parsing. **Blocked IPv4 ranges:**

| Range | Range | Range |
|---|---|---|
| `0.0.0.0/8` | `10.0.0.0/8` | `100.64.0.0/10` (CGNAT) |
| `127.0.0.0/8` | `169.254.0.0/16` | `172.16.0.0/12` |
| `192.0.0.0/24` | `192.0.2.0/24` | `192.88.99.0/24` |
| `192.168.0.0/16` | `198.18.0.0/15` | `198.51.100.0/24` |
| `203.0.113.0/24` | `224.0.0.0/4` | `240.0.0.0/4` |
| `255.255.255.255/32` | | |

Anything that isn't a valid IPv4 address is blocked. IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is classified by its IPv4 part, wherever IPv6 forms appear.

**DNS:**
- Resolve A, AAAA and CNAME once, with a 5 s timeout.
- The Destination is the first A record that the policy allows. If none is allowed, the Trace fails with `BLOCKED_DESTINATION`.
- The Destination IP is the only address passed to the Trace Source. Globalping receives the IP literal. The one exception: if Globalping refuses the HTTP Check's Host override, the HTTP Check is retried with the hostname for the Probe to resolve, flagged with `HOST_OVERRIDE_UNSUPPORTED` (decided on #20). The `mtr` always gets the IP literal.

## 5. Outbound HTTP (local Trace Source only)

In the default Globalping configuration, the API makes no HTTP request to Targets. When `LocalTraceSource` is switched on, the HTTP Check uses a pinned client:

- It uses `undici` with a custom `connect.lookup` that returns the checked Destination IP and refuses any other. It sets `Host`, and SNI for `https`.
- It runs `classify()` again on the socket's actual remote address after connecting.
- It follows at most 5 redirects. Each `Location` goes through the URL rules and DNS + IP policy again before the next request.
- It sends a `GET` and aborts the body after the first byte (reading at most 64 KB). Its total timeout is `HTTP_CHECK_TIMEOUT_MS`.
- Its User-Agent is `Voyager/1.0 (+<repo url>)`, and it sends no cookies or credentials.

## 6. Running processes (local Trace Source only)

- It uses `child_process.execFile('traceroute', [...fixedFlags, ip])`, with `shell: false` and a fixed argument list. The only variable argument is the checked IP string.
- `MAX_HOPS` = 30, with a per-probe wait of 2 s and a process timeout of `TRACE_TIMEOUT_MS`. The process is killed on abort.
- It runs as a non-root user inside the container.

## 7. Abuse limits (`limits/`)

| Limit | Default | Response |
|---|---|---|
| Traces running per IP | 1 | 429 `CONCURRENT_TRACE` + `Retry-After` (until the running Trace's timeout) |
| Traces per IP per minute / hour | 3 / 20 | 429 `RATE_LIMITED` + `Retry-After` |
| Traces app-wide per hour | 200 (2 Globalping tests per Trace against the 500/hour quota) | 429 `CAPACITY_EXCEEDED` + `Retry-After` |
| Trace duration | 60 s | Truncate or fail |
| HTTP Check | 10 s | Warning |
| Request body | 4 KB | 413 |
| Open SSE connections per IP | 3 | 429 `RATE_LIMITED`, no `Retry-After` |
| Traces in memory | 500 (oldest finished evicted first) | With none finished, 429 `CAPACITY_EXCEEDED` + `Retry-After` |

- Each limit is set by an environment variable ([architecture.md §5](./architecture.md#environment-variables)); the defaults are the values above.
- Limits are checked in the order of the table: an IP's running Trace, then its minute and hour, then the app-wide hour. `Retry-After` is the seconds until the oldest counted start leaves its window.
- Only accepted (`202`) Traces count: a refused URL uses up nothing. A Trace's running slot is freed when its run ends, whatever the cause, and at once when it is cancelled (`DELETE`).

- The client IP comes from `X-Forwarded-For` with `TRUST_PROXY_HOPS = 3`: Render's in-container proxy (the socket peer), Render's internal proxy and the Cloudflare edge. A client-supplied `X-Forwarded-For` is prepended, so counting from the right can't be spoofed ([spike 0001](../spikes/0001-render-network-feasibility.md)). If the resolved client IP falls in a blocked range, the proxy chain has changed: log a warning.
- Counters live in memory, which is correct only while there is a single instance ([ADR-0004](../adr/0004-sse-over-ephemeral-in-memory-traces.md)).

## 8. Information exposure

- Internal Hops: addresses in blocked ranges are replaced by `kind: 'internal'` on the server, before any event is emitted. This covers Render's internal network when tracing locally, and the Probe's own LAN.
- 5xx responses carry only `code: INTERNAL` and a request ID. Stack traces are logged, never returned.
- `/health` returns only the status and the git SHA.
- Headers: `@fastify/helmet` defaults. CORS allows only the exact origins in `CORS_ALLOWED_ORIGINS`, with methods `GET, POST, DELETE` and no credentials.
- Secrets (`GLOBALPING_TOKEN`, the MaxMind account in the `GeoIP.conf` secret file, the deploy hook `RENDER_DEPLOY_HOOK_URL`) are kept only in Render and GitHub secrets. `GeoIP.conf` is a Render secret file mounted as a Docker build secret into the one `RUN` that downloads GeoLite2, so it is never stored in an image layer or passed as a build arg; `.dockerignore` keeps any local copy out of the build context.

## 9. Privacy and logging

- Each log line is pino JSON. It records the request ID, Trace ID, Target hostname, Phase durations, Trace Source, the Origin's kind and codes. Never where the Probe is: unless the fallback fired, that is the Viewer's country (#86).
- Viewer IPs appear in logs only as a truncated salted hash, with the salt regenerated at each process start.
- Rate-limit state is held in memory and expires with its window.
- The Viewer's country is looked up in GeoLite2 City on our server, from the client IP derived through `TRUST_PROXY_HOPS`, and used only to choose the Probe; neither the country nor the IP is logged or stored (#86). The browser is never asked for its location, and the page states the Origin and why it was chosen (FR-24).
- The only data sent to RIPE IPmap is the addresses of a Route: the Destination and the Responding Hops, all public IPs, in one batch per Trace. The Viewer's IP is never sent, nor any Internal Hop's address ([ADR-0006](../adr/0006-placement-uses-ripe-ipmap-before-geolite2.md)).
- The "About & privacy" dialog (FR-29) states that Globalping measurement results are public, and credits RIPE IPmap, OurAirports and GeoLite2, GeoLite2 in MaxMind's required wording. The credits line at the panel's foot credits all three too.

## 10. Dependency and supply-chain hygiene

- Lockfile committed, `npm ci` in CI, `npm audit --omit=dev` (high or above fails CI), Dependabot weekly.
- Docker base image pinned by digest, and the runtime image runs as a non-root user.
