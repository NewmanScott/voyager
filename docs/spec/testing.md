# Testing strategy

**Goal:** confidence in the parts most likely to be wrong (security rules, parsing, Phase logic, placement) with fast tests that never call live services in CI.

## 1. Layers

| Layer | Tool | Scope | Runs in CI |
|---|---|---|---|
| Unit | Vitest | Pure modules on both sides | Yes |
| API integration | Vitest + Fastify `inject` | Routes, the Trace lifecycle and SSE, using a `FakeTraceSource` | Yes |
| Adapter contract | Vitest + recorded fixtures | `GlobalpingTraceSource` against recorded Globalping responses (with `undici` MockAgent) | Yes |
| Component | Vitest + Angular Testing Library | Panels, forms, `TraceStore`, the globe adapter's inputs and events (globe.gl mocked) | Yes |
| End-to-end | Playwright | The main flow against the API with `TRACE_SOURCE=fake`, which plays back the recorded fixtures over real SSE (`npm run e2e`, its own CI job) | Yes |
| Live smoke test | Node script | One real Trace through the deployed API (example.com) | Manual / after deploy, never blocks a merge |

## 2. Must-have unit coverage

- **`ip-policy`:** every blocked range at its edges (first and last address, one outside), IPv4-mapped IPv6, and malformed input (blocked).
- **`target`:** every URL rule, the punycode case, adding a scheme to a bare host, and rejected suffixes.
- **`dns` selection:** mixed allowed and blocked records, AAAA only, CNAME chains, a timeout.
- **Parsers:** Globalping `mtr` result → `RawHop[]`, including `*` hops, several IPs at one TTL (load balancing: the first responder is kept and the others listed), and hops redacted as internal. Local `traceroute` lines, if that source is built.
- **Enrichment:** placement decisions for each reason, and the plausibility check (a boundary just inside and just outside the allowed distance, and an Origin without a point).
- **Phase state machine:** every allowed transition, illegal transitions throw, timeout before and after the first Hop, cancellation.
- **Limits:** windows, concurrency release on every terminal path (including errors and aborts), and `Retry-After` values.
- **Replay engine (web):** segment durations with negative ΔRTT, speed changes partway through, pause and resume, looping.
- **Globe mappers (web):** Trace → markers and arcs, with dashed segments over Unplaced Hops, and no line to Viewer Location.

## 3. Fixtures

- `packages/contracts/fixtures/` holds recorded Globalping runs (they are public) for several cases: a reachable destination, one that's not reached, mostly silent hops, a destination behind a CDN, and no Probe available.
- `fixtures/recordings/` holds Routes in the shared Hop model (`TraceRecording`), as the `FakeTraceSource` plays them back. For now they are hand-written, not captured: Destinations use documentation IPs (RFC 5737) or example.com's, hostnames end in `.example`, and the transit Hops are illustrative public and private addresses. The raw Globalping responses the adapter tests parse arrive with the Globalping source (#19).
- The same fixtures feed the API integration and adapter tests, the Playwright run (through the `FakeTraceSource`), and offline development of the frontend.
- The fixtures are checked against the contracts schemas in a test, so a schema change that breaks a fixture fails CI.

## 4. Deliberately not tested

- WebGL rendering inside globe.gl. It's a third-party library, and the adapter boundary is tested instead.
- Live Globalping or GeoLite2 accuracy. These are covered by the smoke test and the spike, not CI.
- Load testing beyond the rate-limit unit tests.

## 5. Quality gates (CI)

`lint` (ESLint + Angular ESLint), `typecheck` (strict TS, `noUncheckedIndexedAccess`), `test` (coverage reported, with an 80% threshold on lines for `apps/api/src/{ip-policy,target,dns,enrichment,traces,limits}`), `build` for both apps, and `npm audit --omit=dev --audit-level=high`.
