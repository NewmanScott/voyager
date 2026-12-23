# Architecture

See [`GLOSSARY.md`](../../GLOSSARY.md) for terms and [`docs/adr/`](../adr/) for why the major decisions were made.

## 1. System context

```
                ┌───────────────────────────── Render (Virginia) ─────────────────────────────┐
 Viewer ──HTTPS──▶ voyager-web (static site: Angular 21)                                     │
   │            │                                                                            │
   └──HTTPS/SSE─▶ voyager-api (Docker web service: Node 22 + Fastify)                         │
                │     ├─ GeoLite2 City + ASN (.mmdb, baked into image)                       │
                │     ├─ system DNS resolver                                                 │
                │     └─ [optional] local traceroute (UDP, unprivileged)                     │
                └──────────┬──────────────────────────────┬──────────────────────────────────┘
                           │ HTTPS (token)                │ HTTPS: Hop and Destination IPs only
                           ▼                              ▼
                 Globalping API ──▶ Probe near the Viewer ──▶ mtr + http ──▶ Destination
                                                 RIPE IPmap API (placement, ADR-0006)
```

- The browser talks only to `voyager-web` and `voyager-api`.
- In the default configuration, `voyager-api` never opens a connection to a user-supplied host. Only Globalping Probes do ([ADR-0003](../adr/0003-origin-is-a-probe-near-the-viewer.md)).
- Besides Globalping, `voyager-api` calls only RIPE IPmap, with the addresses of a Route (security.md §9).

## 2. Repository layout

An npm workspaces monorepo:

```
apps/
  web/                 Angular 21 app (standalone, signals, zoneless)
  api/                 Fastify API
packages/
  contracts/           Zod schemas + inferred TS types shared by web and api
docs/
  adr/  spec/  spikes/
render.yaml            Render Blueprint for both services
.github/workflows/     ci.yml, refresh-geolite.yml
```

`packages/contracts` is the only code shared between the frontend and backend. It holds the request/response schemas, SSE event schemas, and the error and warning code enums, and the schema of the Natural Earth countries file both read (#45).

## 3. Backend (`apps/api`)

### 3.1 Modules

| Module | Responsibility | Depends on |
|---|---|---|
| `http/` | Fastify routes, Zod type provider, problem+json error handler, OpenAPI; applies the limits to each request | `traces`, `viewer`, `limits` |
| `traces/` | Creates Traces, runs the Phase state machine, cancels them, and emits events to subscribers | `target`, `dns`, `trace-sources`, `enrichment`, `store` |
| `target/` | Parses and normalises URLs, applies the URL rules (no network access) | `ip-policy` |
| `ip-policy/` | Classifies an IP as public or blocked (a pure function) | — |
| `dns/` | Resolves A, AAAA and CNAME with TTLs, then picks the Destination | `ip-policy` |
| `trace-sources/` | The `TraceSource` interface; `GlobalpingTraceSource` and `LocalTraceSource` | `ip-policy` (local) |
| `enrichment/` | Locating IPs in RIPE IPmap and GeoLite2, reading city codes in Hop hostnames, the plausibility check, placement decisions | — |
| `store/` | In-memory Trace map with TTL expiry and a subscriber list per Trace | — |
| `limits/` | Per-IP and app-wide rate limits and concurrency slots | — |
| `viewer/` | The Viewer's country, from the request IP in GeoLite2 City, used only to choose the Probe and never logged (#86) | `enrichment` |
| `config/` | Loads and checks environment variables with Zod at startup (fails fast) | — |

The composition root (`apps/api/src/compose.ts`) is the only place allowed to import every module, to wire them.

### 3.2 The `TraceSource` interface

```ts
interface TraceSource {
  readonly kind: 'globalping' | 'local' | 'fake';
  /** Picks an Origin and starts measuring. Must not resolve hostnames itself. */
  start(req: {
    destinationIp: string;      // already approved by ip-policy
    hostname: string;           // used for the HTTP Check's Host header / SNI
    scheme: 'http' | 'https';
    path: string;
    viewerCountry: CountryCode | null; // ISO 3166-1 alpha-2, parsed in viewer/; null when unknown
    signal: AbortSignal;
    httpCheckSignal: AbortSignal; // aborts with signal, at HTTP_CHECK_TIMEOUT_MS, or once the Trace no longer needs it
    delegationPathSignal: AbortSignal; // aborts with signal, at DELEGATION_PATH_TIMEOUT_MS, or once the Trace no longer needs it
  }): TraceRun;
}

interface TraceRun {
  origin: Promise<{ origin: Origin; warnings: SourceWarning[] }>; // e.g. PROBE_LOCATION_FALLBACK
  hops: AsyncIterable<RawHop>;            // in TTL order; may arrive all at once
  httpCheck: Promise<HttpCheck | null>;  // settles independently of hops; rejects if it can't be run; null if none is run
  httpCheckWarnings: readonly SourceWarning[]; // e.g. HOST_OVERRIDE_UNSUPPORTED, added as they arise, so they
                                          // reach the Trace whatever the HTTP Check's outcome (failed, timed out)
}
```

- **`GlobalpingTraceSource`:**
  - Creates two measurements on the same Probe (a third, `dns`, for the Delegation Path below): `mtr` against `destinationIp`, then, as soon as the `mtr` has its ID, `http` against `destinationIp` with `request.host = hostname`. The second uses Globalping's `locations: <first measurement id>` to reuse the same Probe, and is polled alongside the first.
  - The `http` measurement is a `HEAD` (no body is fetched, so `downloadMs` is often 0 or null) with the Target's scheme (`HTTP`/`HTTPS`), path and query, on the default port. For an IP-literal Target it sends no `request.host`: Globalping accepts only a domain name there. If Globalping refuses the override (`400 validation_error` naming `measurementOptions.request.host`), it retries once with the hostname as the target and no override, so the Probe resolves it, and raises `HOST_OVERRIDE_UNSUPPORTED`. Any status code is `outcome: 'ok'`; a `failed` or `offline` result is `failed`. A redirect is not followed: `redirectLocation` is the `Location` header of a 3xx. The protocol comes from the raw status line (e.g. `HTTP/1.1`).
  - When the Target has a hostname (`delegationHostname`), also creates a `dns` measurement against it with `trace` on (`dig +trace`, query `A`) on the same Probe, and reads its result as the Delegation Path: Globalping lists the replies as `hops`; reply 0 (the Probe's resolver listing the root servers) is left out; each later reply's zone is the `NS` name the reply before it referred to, and its address comes from dig's `;; Received … from IP#53(server)` line naming that server, matched without case or the trailing dot (`null` if there is none); the last reply is the Answer, with an `A` or `CNAME` for the hostname (the CNAME's target is the alias). A failed or offline result (`not-finished`), fewer than two replies (`too-few-replies`), a reply with no `NS` zone (`no-zone`) or no Answer for the hostname (`no-answer`) reject `delegationPath` with `UnusableDelegationPath` and that reason. It is stopped by `delegationPathSignal`, never by the HTTP Check's time limit, and a Globalping error rejects only `delegationPath`; neither error names a server asked ([security.md](./security.md) §9).
  - Polls each measurement waiting 500 ms after each response, sending the last `ETag` as `If-None-Match`. The Trace's `AbortSignal` cancels the requests and the wait.
  - Asks for a Probe in `viewerCountry` (`locations: [{ country }]`). If the country is unknown or Globalping answers `422 no_probes_found`, it asks for `DEFAULT_PROBE_LOCATION` (`[{ magic }]`) and raises `PROBE_LOCATION_FALLBACK`.
  - The Origin comes from the first poll's Probe (city, country, ASN, network, city coordinates; no accuracy radius). The Hops arrive all at once when the measurement finishes; RTTs are computed from the individual replies. The Hops of the latest successful poll are kept: if a later poll fails (error, `429`, unreachable, unexpected response) or the Trace is aborted (timeout, `DELETE`, shutdown) before the measurement finishes, the run first yields the settled Hops of that poll, then passes the failure on. Settled means every TTL up to and including the last one that has an address and at least one timed reply; a TTL before it with no reply yet is yielded as Silent, and the TTLs after it are dropped, since they may still be waiting for their first reply. With no such TTL, nothing is yielded. Limits: the Route is only as recent as the last poll (up to one poll interval behind), and a TTL shown as Silent might have answered had the measurement finished.
  - Globalping's `mtr` JSON has one address per TTL (and the raw mtr output in the recorded runs one line per TTL), so a Hop never lists other responders. Which responder Globalping reports when several answer at one TTL (load balancing) has not been observed. The `_gateway` name mtr gives the first Hop is not reverse DNS and is dropped.
  - A Globalping error, a `429` (rate limit or quota), no Probe at `DEFAULT_PROBE_LOCATION`, an unreachable API or an unexpected response make the run unavailable (`TRACE_SOURCE_UNAVAILABLE`). A Probe whose `mtr` ends `failed` or `offline` still yields the Hops it found first.
- **`LocalTraceSource`** (switched on only if the spike passes; **it failed**, see [spike 0001](../spikes/0001-render-network-feasibility.md), so this source is not built in the MVP):
  - Runs `traceroute -U -n -q 3 -m 30 -w 2 <ip>` with `execFile` (never a shell), with the IP as the only variable argument. It parses each line as it streams in.
  - Runs the HTTP Check with the pinned HTTP client ([security.md](./security.md) §5).
  - Its Origin is the API server, located through GeoLite2 on its own public IP.
- **`FakeTraceSource`** (`TRACE_SOURCE=fake`): plays back the recording `FAKE_RECORDING` names (default `reachable`) from `packages/contracts/fixtures/recordings/` with no network access, for tests, offline work and the end-to-end test. The recorded Destination is swapped for the one being traced. With `FAKE_DNS=true` the Target's hostname is answered from a recorded zone too, so the recording's Delegation Path plays back without the system resolver. Selected only by configuration, and for development and tests only: config refuses `TRACE_SOURCE=fake` when `NODE_ENV=production`, and the production image does not ship the recordings.
- Fallback across sources is forbidden ([ADR-0002](../adr/0002-globalping-default-trace-source-no-silent-fallback.md)).

### 3.3 Trace lifecycle

```
POST /traces
 ├─ limits.acquire(ip)               → 429 if over the limit
 ├─ target.parse(url)                → 400 problem if invalid
 ├─ store.create(trace{phase:resolving}) → 202 {traceId}
 └─ async runTrace(trace):
     (POST)     viewer country ← GeoLite2 City(request.ip via TRUST_PROXY_HOPS); null when unknown
     resolving  dns.resolve(hostname) → pick the first A record that ip-policy allows
     tracing    source.start(...)     → emit origin (+ its warnings), emit hop* as they arrive (raw, unenriched)
                                         httpCheck runs at the same time
                                         once the Route ends: emit warning* (TRACE_TRUNCATED,
                                         DESTINATION_NOT_REACHED), not only at ready (#18)
     enriching  await one RIPE IPmap request, then check the Origin against the Route (ORIGIN_LOCATION_DOUBTFUL if it is wrong),
                then enrich the Destination and every Responding Hop
                (IPmap, then the hostname's city code, then GeoLite2 read locally, + plausibility); emit hop updates; ENRICHMENT_PARTIAL if any Responding Hop is Unplaced
                await delegationPath (bounded by DELEGATION_PATH_TIMEOUT_MS and the overall timeout); emit it if there is one
                await httpCheck (bounded by HTTP_CHECK_TIMEOUT_MS and the overall timeout);
                emit its warnings, httpCheck, and HTTP_CHECK_FAILED if it failed or timed out
     ready      add the summary (destinationReached); emit completed
     on error   emit failed{code}; on abort, stop quietly
     finally    limits.release(ip); store.expireAt(now + TRACE_TTL)
```

- An `AbortController` per Trace enforces `TRACE_TIMEOUT_MS` (60 s) and `DELETE` cancellation.
- The HTTP Check has its own budget, `HTTP_CHECK_TIMEOUT_MS` (10 s), from when the Trace Source starts. A check that can't be run (a Globalping error) is `failed`; one still running when its budget or the Trace's timeout passes is `timeout`. Either way the Trace records that `httpCheck`, adds `HTTP_CHECK_FAILED` and still reaches `ready`. Once the Trace has finished or failed, the HTTP Check is aborted.
- The Delegation Path has its own time limit, `DELEGATION_PATH_TIMEOUT_MS` (20 s), from when the Trace Source starts; the HTTP Check's budget doesn't stop it (#100). `ready` waits for it. When there is none for a hostname Target, the API logs one line with a `reason` and the Phase the Trace was in, and the Viewer gets no Warning: `info` "Delegation Path left out" for `time-limit`, `trace-stopped` (`TRACE_TIMEOUT_MS`), `not-finished`, `no-zone`, `too-few-replies` or `no-answer`; `warn` "Delegation Path could not be measured" with `unavailable` for a Globalping error. No line names a server asked (security.md §9); an IP-literal Target, a cancelled Trace and one that has already failed log nothing.
- If the timeout fires after at least one Hop has arrived, the Trace moves on to `enriching` with the Hops so far, `TRACE_TRUNCATED`, and `DESTINATION_NOT_REACHED` unless the Destination is among them. If it fires before any Hop, the Trace fails with `TRACE_TIMEOUT`.
- The same holds when the Trace Source fails (`TRACE_SOURCE_UNAVAILABLE`) after at least one Hop: the Trace is `ready` with the Hops so far, `TRACE_TRUNCATED` and (unless the Destination is among them) `DESTINATION_NOT_REACHED`, because `failed` is only for when there is nothing honest to show (PRD principle 4). Before any Hop, it fails with `TRACE_SOURCE_UNAVAILABLE`.
- "At least one Hop" counts the Hops the Trace Source has yielded when it stops. `GlobalpingTraceSource` yields a measurement's Hops only when it finishes, so on a failure or abort mid-measurement it first yields the settled Hops of its last successful poll (§3.2); if that poll had none, the Trace fails as above.

### 3.4 Enrichment and placement

Enrichment tries more than one placement source for each Responding Hop, in order ([ADR-0006](../adr/0006-placement-uses-ripe-ipmap-before-geolite2.md)). A source's location is used only if it passes the plausibility check; one that fails falls through to the next source. The decision, the anycast rule included, is one pure function over the sources' answers, the Hop's minimum RTT, whether it is the Destination Hop, and the Trace's Reference (the Origin's point, or a Hop's location when the Origin is doubtful: see the Origin check below).

1. **Anycast:** only the Destination can be anycast (#49). If RIPE IPmap's latency engine reports `anycast: true` for the Destination Hop (the Responding Hop whose IP is the Destination's), it is `{ placed: false, reason: 'anycast' }` and no source places it. For any other Hop, an anycast answer counts as no IPmap answer: the Hop goes on to the hostname step, then GeoLite2.
2. **RIPE IPmap:** used only when its answer has a `latency` contribution. Its accuracy radius is `latency.radius.maxDistanceMetres`. If it passes the check, the Hop is `{ placed: true, source: 'ipmap' }` and takes IPmap's city, country and point.
3. **Hostname:** the city code a carrier puts in the Hop's hostname (#44; spike 0002 §2). Only hostnames under an allowed carrier suffix are read, each with one pattern anchored to the end of the name that reads the one position where that carrier puts its code, never a scan of the whole name:

   | Suffix | Where the code is | Example |
   |---|---|---|
   | `twelve99.net`, `telia.net` | the leading 3 letters of the first label, before a `-` | `chi-bb2-link.ip.twelve99.net` → CHI |
   | `cogentco.com` | the label before `atlas` | `be3150.rcr71.buf03.atlas.cogentco.com` → BUF |
   | `he.net` | the label after `coreN` | `core1.chi1.he.net` → CHI |
   | `zayo.com` | the label before `<cc>.zip.zayo.com` | `ae6.mpr1.tor3.ca.zip.zayo.com` → TOR |
   | `gtt.net` | after `crN-` in the second label | `ae0.cr0-chi1.ip4.gtt.net` → CHI |

   `level3.net` and `ntt.net` are left out: they use place names and CLLI codes, not IATA. The code is looked up first in the carrier's own code table, for carriers whose codes are not IATA (Arelion: `nyk`→NYC, `sjo`→SJC, `hbg`→HAM, `dls`→DFW and others), then in a small hand-kept table of metro codes that are not airports (CHI, NYC, WDC, TOR, LON, PAR, TYO, STO, MIL), then in a committed subset of OurAirports (large and medium airports with an IATA code; `apps/api/src/enrichment/data/`, public domain, no network call at runtime). A known code gives that city's point with a 50 km accuracy radius. If it passes the check, the Hop is `{ placed: true, source: 'hostname' }` and takes that city, country and point. An unknown code, another carrier's hostname or no hostname gives nothing from this step.
4. **GeoLite2 City:** locate the IP (location point, accuracy radius, city, country). If it passes the check, the Hop is `{ placed: true, source: 'geolite2' }`.
5. **Otherwise** the Hop keeps GeoLite2's location and is Unplaced with GeoLite2's reason. Country-only results give `reason: 'country-only'`, and so does a city with no point, but only when the country passes the edge check below; one that fails it gives `reason: 'implausible'`. No result gives `reason: 'no-location'`. A city-level point that fails the check gives `reason: 'implausible'`.

**Plausibility check:** the largest possible distance is `maxKm = (rttMin_ms / 2) × 200 km/ms`, using light in fibre at about ⅔c, plus the source's accuracy radius, plus the Reference's radius. If the great-circle distance from the Reference is greater than `maxKm`, the location fails. If the Origin has no point, the check is skipped. A Hop is placed only with a city-level point that passes the check.

**Edge check** (#45): a location with a country but no city point is checked by its country instead, since the web app shades that country. It is `country-only` only when the great-circle distance from the Reference point to the country's nearest edge (0 km if the point is inside the country) is at most `(rttMin_ms / 2) × 200 km/ms` plus the Reference's radius; otherwise it is `implausible`. With no Reference, there is no check. The shapes are Natural Earth 1:110m admin-0 countries, v5.1.2, matched on `ISO_A2_EH` (in 110m, `ISO_A2` is `-99` for France and Norway). There is one copy, `apps/web/public/geo/ne_110m_admin_0_countries.geojson`, which the API image ships too. A country with no shape at 110m (such as Singapore or Malta) is not checked: the Hop stays `country-only`.

**Origin check** (#54): Globalping's stated location for a Probe can be wrong, and then every Hop fails the check. So once IPmap has answered, and before any Hop is placed, the Origin's stated point is checked against the Route, once per Trace, by one pure function (`referenceFor`):
- The evidence is the Responding Hops IPmap places with latency evidence (step 2), the most trusted locations there are.
- The Origin is doubtful when there are at least 2 such Hops and more than half of them fail the plausibility check from its stated point. With fewer than 2, or half or fewer failing, the Reference is the stated point with a radius of 0 km.
- A doubtful Origin's Reference is the IPmap location of the evidence Hop with the lowest minimum RTT. Its radius is that location's accuracy radius plus `(rttMin_ms / 2) × 200 km/ms`. This is the triangle inequality: the Probe is within that distance of the Reference, so adding it to every Hop's `maxKm` can only widen the check, never make it too tight. Every Hop, the Reference Hop included, then goes through the steps above against the Reference.
- A doubtful Origin raises `ORIGIN_LOCATION_DOUBTFUL`, before any Hop is sent again enriched, naming the stated city and the Reference Hop's city. The Origin itself is not changed: the `origin` event and snapshot keep Globalping's stated city and point, so the page claims no more than it knows.

**IPmap requests:**
- One batched `GET https://ipmap-api.ripe.net/v1/locate/all?resources=…&client=voyager` per Trace, sent once the Route ends. Enrichment awaits its answer (or its failure), then reads GeoLite2, a local synchronous lookup, for each address; running the two in parallel would gain nothing. It holds the Destination and the Responding Hops: only public addresses, never the Viewer's IP (security.md §9).
- Each attempt has a 2 s timeout, and the request also stops with the Trace. An attempt that fails in a way that looks transient (a 5xx, its timeout or a network error) is retried once, after a 250 ms pause the Trace's end cuts short (#104); a 429, any other 4xx or an answer not in IPmap's shape is not. The log line for IPmap's answer says how many attempts it took, and a retried failure is logged at `warn`. Answers are cached in memory, at most 20,000 addresses, least recently used out first; a failed request caches nothing.
- An IPmap failure never fails a Trace: every Hop is placed from its hostname and GeoLite2 alone, and the Trace gets `IPMAP_UNAVAILABLE`. `IPMAP_ENABLED=false` switches IPmap off, with no Warning.
- With `TRACE_SOURCE=fake`, IPmap answers come from recorded responses (`packages/contracts/fixtures/ipmap/`), so a played-back Route's addresses are never sent anywhere.

The ASN and network owner always come from GeoLite2 ASN.

- A country-level answer keeps only its country: GeoLite2's point for it is the country's centre, not the address, so `point` and `accuracyRadiusKm` are `null`. An implausible Hop keeps its location; it is only not placed.
- Each Responding Hop is sent again as a `hop` event with the same `index` and `enriched: true`. If any Responding Hop is Unplaced, the Trace gets `ENRICHMENT_PARTIAL`.
- Without the `.mmdb` files the API refuses to start in production. In development it logs one warning, and every Responding Hop that neither IPmap nor its hostname places is Unplaced with `no-location` (so `ENRICHMENT_PARTIAL`).

Internal and Silent Hops are never enriched. The Destination is located in GeoLite2 and is always shown in the summary, with no placement. It is labelled `anycast: true` when IPmap finds it anycast, and is then shown as "Anycast: served from many locations", not as a city. **Name servers** (#94): each reply on the Delegation Path is placed by the same steps, with its reply time as the minimum RTT and the same Reference as the Hops, from a second IPmap batch holding only the replies' public addresses, sent once the Delegation Path arrives. A reply with no address, or one that is not public, is `no-location` and nothing is looked up for it. RIPE IPmap finding a name server anycast leaves it `{ placed: false, reason: 'anycast' }`, whatever the other sources say. The hostname step reads the server's name, which in practice is under no carrier suffix. An IPmap failure here raises no Warning and is only logged; every name server is then `no-location`, since none can be known not to be anycast (a root server would otherwise be drawn where GeoLite2 guesses). IPmap switched off (`IPMAP_ENABLED=false`) is not a failure: the name servers are then placed as the Hops are. No `ENRICHMENT_PARTIAL` is raised for a name server.

The Trace moves to `enriching` once IPmap has answered, and its snapshot from then on carries the enriched Destination (as does `completed`).

### 3.5 Eventing

`store` keeps an ordered event log for each Trace. An SSE subscriber first receives all past events, then live ones, so a late or reconnecting subscriber catches up exactly. The log is part of the Trace snapshot and expires with it.

## 4. Frontend (`apps/web`)

### 4.1 Structure

```
src/app/
  core/          api client, SSE client (EventSource + Zod validation), config loader, health warm-up, country names, the reduced-motion token, strip scrolling and roving-tabindex keys (pure) (shared)
  trace/         TraceStore (signals): current trace, phase, hops, warnings; submit/cancel
  globe/         GlobeViewComponent (globe.gl adapter), RenderOnDemand (its render loop), replay engine (pure), ReplayPlayer (its clock), marker/arc/country mappers (pure), camera framing (pure), globe-fallback (the 2D route summary), space-backdrop (the still stars)
  panels/        phase-indicator, viewer-tabs, trace-summary, count-up, hop-list, hop-strip, hop-popup, replay-controls, http-check-panel, dns-panel, failure-notice, about-dialog, sheet-handle and bottom-sheet (its drag, pure), route-text (pure, with the Origin statement, #86)
  walkthrough/   walkthrough (pure: a Trace snapshot → its Lessons), one pure module per Lesson, figures/ (one component per Lesson figure), WalkthroughPanel (rail, Lesson, Back/Next)
```

- **State:** one signal-based `TraceStore`. Components read computed signals. Only `TraceStore` talks to the Trace endpoints; `HealthWarmup` calls `/health`, and nothing else calls the API.
- **Name servers on the globe** (#94): `placedNameServers` (pure, `globe/globe-route.ts`) gives one `GlobeNameServer` (its point, zone and a label naming the zone, the server and its place) per Delegation Path reply whose placement is `placed`; an anycast, `no-location` or otherwise Unplaced name server gets none. The adapter draws each as a still Data Blue ring with its zone beside it, an image named by the label, that takes no clicks, faint as the Hops are faint. They are not markers: no arc reaches them, the Replay and the camera framing ignore them, and the Route's outline does not cover them. The 2D route summary (FR-27) lists the same name servers, under their own "Name servers" heading after the Route. The DNS Lesson's ladder labels an anycast name server "Answered by the nearest copy."
- **Globe adapter:** `GlobeViewComponent` takes `markers`, `arcs`, `countries`, `packet` (a signal of the Replay's packet: a point and an altitude on its arc, or `null`; a signal so that a frame moves only the packet and the page is not checked again, #68), `focusedHopId` and `nameServers` as inputs, and emits `markerClick`, `markerHover`, `countryHopPick` and `countryShapesLoad`. All mapping from the Trace to globe data happens in pure functions outside the component, so it can be tested. Popups use globe.gl's `htmlElementsData`, so they stay attached to markers as the globe rotates. The packet is not one of them: the adapter places it itself from globe.gl's `getScreenCoords`, hidden behind the globe by globe.gl's own horizon test (`isBehindGlobe` in `globe/framing.ts`), so a Replay frame hands globe.gl nothing (#77). **Rendering on demand** (#77): globe.gl draws the whole scene every animation frame even when nothing moves, which in software WebGL kept the main thread busy all the time. `RenderOnDemand` (`globe/render-on-demand.ts`) pauses its loop (`pauseAnimation`) once the latest change has shown and resumes it for the next: new data (1.1 s, for three-globe's transitions), a camera move (its tween and 100 ms), the pointer over the globe or a step of the controls' drift (300 ms, for globe.gl's hover check, clicks and damping). A timer stops the loop once the time is over, but new data also needs a frame drawn once three-globe has taken it in (#80): until that frame the loop goes on, so it stops on the timer or on that frame, whichever comes later. three-globe takes new data in on a 1 ms timer (kapsule's debounce), so the loop counts it taken in after 16 ms (one frame's time), its HTML elements reach the page only on a frame drawn after that, and in software WebGL one frame can outlast the whole time asked for. The pointer and the camera wait for no frame: on a CI runner, where each frame is slow, waiting for one after every wake made the e2e run half as long again. The globe is resized only once its box has held its size for 150 ms, then drawn once: dragging the phone's sheet changes the box on every step. `countries` are the countries of country-only Hops (#45): the adapter turns each code into its Natural Earth 110m shape, loaded from `public/geo/` only once there is a country to shade, and leaves out a country with no shape. Once the shapes load it emits `countryShapesLoad` with the codes that have one, so the page knows, through a pure function, whether a Hop's popup opens at its country or at its chip in the Hop strip (#72).
- **Replay engine:** pure functions in `globe/replay.ts` (#25). One packet marker travels the Route per loop. Its segments are the drawn arcs, `toGlobeRoute`'s arcs in Route order (Origin → each Placed Hop → the Destination marker; a dashed arc over Unplaced Hops is one segment), each with ΔRTT = `rtt.minMs` at its end minus at its start, the Origin counting as 0. A segment takes `max(ΔRTT, 5 ms) × 40` ms at 1×; after the last one the packet waits 1.5 s at the Destination, then the Replay loops. The clock accumulates `dt × speed`, so pause and speed only change the clock and a speed change never makes the packet jump; restart sets it to 0. `packetAt(segments, elapsedMs)` gives the segment and fraction (or "at the Destination"), and `packetPoint` puts the packet on the arc's raised curve as globe.gl draws it (the arcs' altitude scale is one shared constant). `ReplayPlayer` drives the clock with `requestAnimationFrame`, only while playing; its `controls` signal (playing, speed) changes only when they do, so a frame re-renders only the packet on the globe and the Hop strip's current chip (#68). The Replay starts when the Trace reaches `ready` (paused at the Origin if `prefers-reduced-motion` is set then), a new Trace stops it and the next Replay starts again at 1×, and with fewer than two drawn markers, without WebGL or when globe.gl fails to load there is no Replay and its controls (`replay-controls`) are hidden.
- **Origin statement** (#86): `originStatementText` (pure, `panels/route-text.ts`) turns the Origin and the Warnings into the Trace tab's "Origin" section (FR-24): the Probe's country, named through `countryNameInSentence` ("the United States"), and why: the Viewer's country, or the default location when `PROBE_LOCATION_FALLBACK` was raised. It states the reason itself rather than pointing at the Warning, as Warnings show only once the Trace is ready. Voyager never shows where the Viewer is: nothing calls `navigator.geolocation`, and the globe draws only the Route.
- **Walkthrough** (#59, #60): `walkthrough(trace)` in `walkthrough/walkthrough.ts` is a pure function from a Trace snapshot (`WalkthroughTrace`: the client's Phase, the Target, `dns`, TraceStore's `destination` (the DNS pick or the IP-literal Target), `origin`, `hops`, `summary`, `httpCheck`, `warnings`, the failure code (the `code` on `TraceStore.failure`, set from a `failed` event, `null` for a failure with none), and `anycast` from the enriched Destination) to its Lessons in cycle order. Each Lesson has an id, a rail title and a heading, and is either `waiting` with a reason or `ready` with its `byline` (who measured it, `null` until the Origin is known; "About this Trace as a whole" for Limits), the "what happened here" and "how it works" paragraphs, and its own data, keyed on its id. The Lesson text is hand-written templates filled with the Trace's numbers, and lives with its Lesson, one pure module each: the URL and Path Lessons in `walkthrough.ts` (URL `parts`; Path `focusHop`), `dns-lesson.ts` (`records`: the hostname, its CNAME chain, then each address with its TTL, the Destination marked; #61), `round-trips.ts` (`measurer`, `sum` and `counterExample`, great-circle distance from the Origin's point at 200 km/ms, the figure of Enrichment's plausibility rule, §3.4, none from an Origin with ORIGIN_LOCATION_DOUBTFUL, and `focusHop`; `roundTripsView` lays the sums out for the bars; #62), `route-shape.ts` (Silent hops `focusHop`; Networks `networks`, the first answering network then each it crossed into, by ASN, and `focusHop`; #63), `http-lesson.ts` (`waterfall`: its parts placed on a bar from 0 to 1, their sum, and the average-round-trip tick or `null`; none for a check that got no response; its part names shared with the HTTP Check panel through `TIMING_LABELS`; #64), `limits.ts` (#65) and `failure-lessons.ts` (`dns-failure` for DNS_NO_RESULT and DNS_FAILURE, `ipv4` for NO_IPV4, in the DNS Lesson's place; one record keyed by failure code says whether a failed Trace has a Walkthrough, `failedTraceHasWalkthrough`, and which Lesson explains it; #65). They share only `lesson.ts` (the snapshot and Lesson types), `measurer.ts` (one source for who measured a Lesson: `routeMeasurer(origin)` for the Route and the HTTP Check, `lookedUpBy(resolver)` for DNS) and `wording.ts` (counting, lists, rounding, place names); no Lesson module imports `walkthrough.ts`, which assembles them, so there is no import cycle. `hop-explanations.ts` gives `hopExplanations(lessons, hops)`: the hop rows with an "Explain" link (the first row of each run of Silent or Internal rows, and each row where the ASN changes) and the Lesson each opens, passed to `HopList` as `explanations`; a click emits the Lesson and the row's Hop. A Lesson whose data a finished Trace lacks is left out. Pure helpers in `walkthrough.ts` pick Lessons for the page and the panel: `firstReadyLesson`, `readyLesson(id)`, `lessonHop` (the Hop a Lesson opens: any Lesson's `focusHop`), `adjacentReadyLesson` for Back and Next (passing over waiting Lessons) and `whatFollows` (a ready Lesson, only waiting ones, or the end, where Next becomes Done, or "Try another URL" on a failed Trace, which focuses the URL field). Running Phases come from one place, `trace/client-phase.ts`, which TraceStore uses too, as does `isDiscovering` (Hops may still arrive: before `enriching`). The Target comes from `TraceStore.target`, set from the client's normalised check (`checkTargetUrl`) once the API accepts the Trace, as `CreateTraceResponse` carries no Target, and from the completed snapshot; the IP-literal case comes from TraceStore's `destination.foundBy`. `WalkthroughPanel` shows each Lesson's figure through one `@switch` on its id, each figure its own presentational component in `walkthrough/figures/` with its own styles (URL parts, DNS records, Round trips sums, Networks, the HTTP waterfall), above the Lesson's text. The page owns which Lesson is open: opening one with a Hop (its focus Hop, or the row whose "Explain" link opened it) calls the same `select` as a marker click, so the camera, popup and hop-list highlight behave as for a click, and the Replay is untouched; a popup it opens off the globe is at the Hop's chip in the Hop strip, beside the Lesson (#72), and the Lesson offers "Show Hop N in the Hop strip", which focuses that chip (`HopStrip.focusChip`). The page's "Explain" links (summary, DNS panel, HTTP Check panel) show from one set of ready Lesson ids. The panel focuses each new Lesson's heading, scrolling itself into view first when the heading is off screen, and scrolls the rail sideways so the current Lesson is centred. `WalkthroughPanel` and the summary's "Explain the Path" link carry `KEEPS_POPUP`, so their clicks don't close the popup they open. A new Trace closes the Walkthrough with the rest of the selection.
- **NGXUI:** decorative only (FR-45): `@omnedia/ngx-number-ticker` for the Trace summary's count-up (`panels/count-up.ts`) ([ADR-0001](../adr/0001-globe-gl-over-ngxui-globes.md)). The still stars behind the globe are our own canvas, drawn once (`globe/space-backdrop.ts`, #68), as NGXUI's starry sky redrew its canvas every frame.
- **Runtime config:** the static site's build command writes `config.json` (`apiBaseUrl`) from an environment variable, and the app loads it at startup. No URLs are baked into the bundle.

## 5. Deployment topology

| Service | Render type | Plan | Notes |
|---|---|---|---|
| `voyager-web` | Static site | Free | No spin-down. Build: `npm ci && npm run build -w apps/web`. Publish `apps/web/dist/web/browser`. SPA rewrite to `/index.html`. |
| `voyager-api` | Web service (Docker) | Free, Virginia | Spins down after 15 minutes idle. Health check path `/api/v1/health`. |

- **Docker image:** a multi-stage `node:22-slim` build.
  - A `geolite` stage downloads GeoLite2 City and ASN with MaxMind's `geoipupdate` image (pinned by digest), using the Render secret file `GeoIP.conf` mounted as the Docker build secret `GeoIP_conf` for that one `RUN` (`required=true`: a build without it fails). The runtime stage copies only the two `.mmdb` files to `/data`.
  - `--build-arg GEOLITE2_SOURCE=test` copies MaxMind's public test databases (`apps/api/test-data/geolite2/`) instead, for CI, which has no MaxMind account. The default is `download`.
  - The runtime stage installs `traceroute` (if the local source is switched on) and runs as a non-root user.
- **Deploys:**
  - Auto-deploy from `main` with "After CI checks pass".
  - `.github/workflows/refresh-geolite.yml` runs weekly (and by hand) and POSTs the Render deploy hook, the GitHub secret `RENDER_DEPLOY_HOOK_URL`. It fails if the secret is unset.

### Environment variables

**`voyager-api`**

| Variable | Example | Purpose |
|---|---|---|
| `NODE_ENV` | `production` | |
| `PORT` | `10000` | Set by Render |
| `CORS_ALLOWED_ORIGINS` | `https://voyager-web.onrender.com` | Comma-separated exact origins |
| `TRUST_PROXY_HOPS` | `3` | How many proxy hops to trust when reading `X-Forwarded-For`: Render's sidecar, Render internal, Cloudflare edge ([spike 0001](../spikes/0001-render-network-feasibility.md)) |
| `TRACE_SOURCE` | `globalping` | `globalping` (default) or `fake` (development and tests only: refused when `NODE_ENV=production`). `local` is not built (spike 0001) |
| `FAKE_RECORDING` | `reachable` | Optional; `reachable` is the default. The recording `TRACE_SOURCE=fake` plays back, by file name in `packages/contracts/fixtures/recordings/`; a plain name only |
| `FAKE_DNS` | `false` | Optional; `false` is the default. `true` answers DNS from a recorded zone (`example.com` only) instead of the system resolver, so a hostname Target resolves with no network access. Needs `TRACE_SOURCE=fake`; for tests only |
| `GLOBALPING_API_URL` | `https://api.globalping.io/v1` | Optional; this is the default |
| `GLOBALPING_TOKEN` | *(secret)* | Optional. Without it (or empty), Globalping is called unauthenticated, with lower limits. Never logged |
| `DEFAULT_PROBE_LOCATION` | `Virginia+US` | Globalping `magic` location (terms join with `+`; a comma matches no Probe) |
| `GEOLITE2_CITY_PATH` / `GEOLITE2_ASN_PATH` | `/data/GeoLite2-City.mmdb` / `/data/GeoLite2-ASN.mmdb` | Optional; the defaults are where the image puts them. In production the API refuses to start if either is missing |
| `IPMAP_ENABLED` | `true` | Optional; `true` is the default. `false` switches RIPE IPmap off, so Hops are placed from their hostnames and GeoLite2 alone (ADR-0006) |
| `TRACE_TIMEOUT_MS` | `60000` | |
| `HTTP_CHECK_TIMEOUT_MS` | `10000` | The HTTP Check's own budget; past it the Trace is `ready` with `HTTP_CHECK_FAILED` |
| `DELEGATION_PATH_TIMEOUT_MS` | `20000` | The Delegation Path's own time limit, from `tracing`; past it the Trace is `ready` without one |
| `TRACE_TTL_SECONDS` | `600` | |
| `API_HOSTNAME` | `voyager-api.onrender.com` | Optional. The API's own hostname, refused as a Target (security.md §3.7); defaults to Render's `RENDER_EXTERNAL_HOSTNAME` |
| `RENDER_EXTERNAL_HOSTNAME` | `voyager-api-6zan.onrender.com` | Set by Render, not by us. The fallback for `API_HOSTNAME` |
| `MAX_HOPS` | `30` | |
| `LIMIT_TRACES_RUNNING_PER_IP` | `1` | Optional; this is the default. Running Traces one IP may have at once (security.md §7) |
| `LIMIT_TRACES_PER_IP_PER_MINUTE` / `LIMIT_TRACES_PER_IP_PER_HOUR` | `3` / `20` | Optional; these are the defaults. Traces one IP may start in any minute / hour |
| `LIMIT_TRACES_PER_HOUR` | `200` | Optional; this is the default. Traces everyone together may start in any hour |
| `LIMIT_STREAMS_PER_IP` | `3` | Optional; this is the default. Open event streams one IP may hold |
| `BODY_LIMIT_BYTES` | `4096` | Optional; this is the default. Larger request bodies get `413` |
| `TRACE_STORE_CAPACITY` | `500` | Optional; this is the default. Traces held in memory; the oldest finished one is evicted first |
| `LOG_LEVEL` | `info` | |
| `GIT_SHA` | `3f2c9e1` | Optional. Version reported by `/health`; defaults to Render's `RENDER_GIT_COMMIT`, else `dev` |
| `RENDER_GIT_COMMIT` | `3f2c9e1…` | Set by Render, not by us. The deployed commit SHA; the fallback for `GIT_SHA` |
| `GeoIP.conf` | *(secret file, build only)* | Not an environment variable: a Render secret file, mounted only into the `docker build` step that downloads GeoLite2 (`AccountID`, `LicenseKey`, `EditionIDs GeoLite2-City GeoLite2-ASN`). Render passes environment variables to `docker build` as build args, which can end up in image metadata, so the key is never one |

**`voyager-web`:** `API_BASE_URL` (build time, written to `config.json`).

**Local development:** `.env` files (gitignored), with a committed `.env.example`. `npm run dev` runs both apps. The API defaults to `TRACE_SOURCE=globalping`, and a `fake` source is available for offline work.
