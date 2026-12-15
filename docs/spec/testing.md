# Testing strategy

**Goal:** confidence in the parts most likely to be wrong (security rules, parsing, Phase logic, placement) with fast tests that never call live services in CI.

## 1. Layers

| Layer | Tool | Scope | Runs in CI |
|---|---|---|---|
| Unit | Vitest | Pure modules on both sides | Yes |
| API integration | Vitest + Fastify `inject` | Routes, the Trace lifecycle and SSE, using a `FakeTraceSource` | Yes |
| Adapter contract | Vitest + recorded fixtures | `GlobalpingTraceSource` against recorded Globalping responses (an injected `fetch` replays them; no new dependency) | Yes |
| Component | Vitest + Angular Testing Library | Panels, forms, `TraceStore`, the globe adapter's inputs and events (globe.gl mocked) | Yes |
| End-to-end | Playwright | The main flow against the API with `TRACE_SOURCE=fake`, which plays back the recorded fixtures over real SSE (`npm run e2e`, its own CI job) | Yes |
| Live smoke test | Node script | One real Trace through the deployed API (example.com); `npm run smoke:globalping` runs one real `mtr` and its `http` HTTP Check through `GlobalpingTraceSource` and can re-record the fixtures | Manual / after deploy, never blocks a merge |

## 2. Must-have unit coverage

- **`ip-policy`:** every blocked range at its edges (first and last address, one outside), IPv4-mapped IPv6, and malformed input (blocked).
- **`target`:** every URL rule, the punycode case, adding a scheme to a bare host, and rejected suffixes.
- **`dns` selection:** mixed allowed and blocked records, AAAA only, CNAME chains, a timeout.
- **Parsers:** Globalping `mtr` result → `RawHop[]`, including `*` hops and hops redacted as internal. Globalping's `mtr` JSON has one address per TTL, and the raw mtr output in every recorded run shows one line per TTL, so there are no other responders to list. Several responders at one TTL (load balancing) are therefore not represented in Globalping's data, and the "several IPs at one TTL" case cannot be tested from it; which responder Globalping keeps in that case has not been observed. Local `traceroute` lines, if that source is built.
- **Enrichment:** placement decisions for each reason, and the plausibility check (a boundary just inside and just outside the allowed distance, and an Origin without a point), and the edge check of a country-only location (its country's nearest edge just within and just beyond reach, and a country with no shape) (#45).
- **Phase state machine:** every allowed transition, illegal transitions throw, timeout before and after the first Hop, cancellation.
- **Limits:** windows, concurrency release on every terminal path (including errors and aborts), and `Retry-After` values.
- **Replay engine (web):** segment durations with negative ΔRTT, speed changes partway through, pause and resume, looping.
- **Globe mappers (web):** Trace → markers and arcs, with dashed segments over Unplaced Hops, and no line to Viewer Location.
- **Viewer Location (web, #26):** rounding to 0.1°, the browser first and `/viewer-location` only when geolocation is denied, unavailable or times out, the status texts (naming the marker, and the country-only and "Location unavailable" texts), an earlier press's answer ignored, the camera framing the Route and the Viewer Location together, and no request carrying the browser's coordinates. The end-to-end test stubs the browser's geolocation (or denies it) and never depends on a real IP.

- **Walkthrough (web, #60):** every availability rule (no Walkthrough before the Target is accepted, Path waiting during each running Phase, left out of a finished Trace with no Hops), the URL Lesson for a hostname and for an IP-literal Target, the Path Lesson's Hop count while tracing and once over, the Destination reached and not, its focus Hop, who measured it (Probe, Voyager server, nobody before the Origin is known), and the four recordings run through it. The Lesson helpers on a Lesson list built by hand: Back/Next passing over a waiting Lesson to a ready one beyond it, nothing at either end, what follows (a ready Lesson, only waiting ones, the end), the first ready Lesson and a ready Lesson by id. Page tests in the App harness with the fake event source: the button and its one-line lead appear once the Target is accepted and never open by itself, the rail (visibly titled, current, waiting, jump), Back/Next, Done on the last Lesson closing it, focus on the Lesson heading (the panel brought into view first when the heading is off screen, without motion under reduced motion), close returning focus to the button, the Path Lesson opening the Destination Hop on the globe and in the hop list without WebGL without scrolling to it, with the Replay left as it was, its "Show Hop N in the hop list" link, "Explain the Path" on the summary, and a new Trace closing it. One Playwright test opens it on a recording, moves through it (URL, Path, HTTP), follows the hop-list link and ends with Done.
- **HTTP Lesson (web, #64):** waiting for the HTTP Check while running and left out without one; the waterfall's parts in order, to scale and adding up to the bar, a part the Probe did not measure left out and the DNS time never drawn; the one-round-trip tick; the TCP comparison (matching at one round trip, N round trips otherwise); TLS as about N round trips, at least one, and no TLS version; no TLS for an http Target; the tick, comparison and round trips left out when the Destination was not reached and with HOST_OVERRIDE_UNSUPPORTED; status classes, a redirect not followed, the protocol or its absence; the short version, with no waterfall, for a failed and a timed-out check; the four recordings run through it. Page tests: the Lesson waiting, then ready on the rail, the waterfall's list as its text equivalent with the bar hidden from assistive technology, no waterfall for a timed-out check, and "Explain the HTTP Check" opening it.

## 3. Fixtures

- `packages/contracts/fixtures/globalping/` holds recorded Globalping runs (they are public), recorded by hand with `npm run smoke:globalping -- <ip> --record <name>`: each file is the request and response bodies and ETags of one run, never headers or the token. Cases: `reachable` (default location), `viewer-country` (a Probe in the Viewer's country), `no-probe-in-country` (a real `422 no_probes_found` for a Viewer in AQ, then the default location), `not-reached` (mostly Silent Hops) and `behind-cdn` (a Fastly CDN edge, reached in four Hops); the earlier runs have no `http` measurement. With the HTTP Check (#20): `http-check` (HTTPS `200` with a path and query), `http-redirect` (plain HTTP `301`, not followed) and `host-override-rejected` (a real `400 validation_error` naming `measurementOptions.request.host`, from a Host Globalping refuses). The fake `fetch` replays the `mtr` and `http` exchanges as two separate sequences, as they are polled side by side. Built in the tests from these bodies, not recorded: no Probe at `DEFAULT_PROBE_LOCATION` either (the AQ `422` replayed for the default location too), quota and server errors, failed `mtr` results, in-progress polls with partial Hops (Globalping returned none in the recorded runs, whose in-progress polls had no Hops yet), the Host-override fallback (the recorded `400` spliced before a recorded `http` creation), an in-progress `http` poll, and a failed `http` result (in the shape Globalping returned for a port that never answered).
- `fixtures/recordings/` holds Routes in the shared Hop model (`TraceRecording`), as the `FakeTraceSource` plays them back. For now they are hand-written, not captured: Destinations use documentation IPs (RFC 5737) or example.com's, hostnames end in `.example`, and the transit Hops are illustrative public and private addresses. The exception is `origin-doubtful` (#54), recorded from a live Trace whose Probe's stated location was wrong: its Responding Hops' addresses, hostnames and RTTs are real, private addresses stand in for its Internal Hops (the API had redacted them), and the IPmap answers for its addresses (`fixtures/ipmap/recordings.json`) are the live ones, cut to the fields Voyager reads. The raw Globalping responses the adapter tests parse are in `fixtures/globalping/` (above).
- `apps/api/test-data/geolite2/` holds MaxMind's public GeoLite2 City and ASN test databases (made-up locations, from the MaxMind-DB repository under its MIT/Apache-2.0 licence). The enrichment unit tests, the API integration tests, the Playwright run and the CI Docker image (`GEOLITE2_SOURCE=test`) use them; nothing downloads GeoLite2 in CI.
- The same fixtures feed the API integration and adapter tests, the Playwright run (through the `FakeTraceSource`), and offline development of the frontend.
- The fixtures are checked against the contracts schemas in a test, so a schema change that breaks a fixture fails CI.

## 4. Deliberately not tested

- WebGL rendering inside globe.gl. It's a third-party library, and the adapter boundary is tested instead.
- Live Globalping or GeoLite2 accuracy. These are covered by the smoke test and the spike, not CI.
- Load testing beyond the rate-limit unit tests.

## 5. Quality gates (CI)

`lint` (ESLint + Angular ESLint), `typecheck` (strict TS, `noUncheckedIndexedAccess`), `test` (coverage reported, with an 80% threshold on lines for `apps/api/src/{ip-policy,target,dns,enrichment,traces,limits}`), `build` for both apps, and `npm audit --omit=dev --audit-level=high`.
