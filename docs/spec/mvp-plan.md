# MVP implementation plan

Milestones are ordered by risk: unknowns are resolved first, then a deployed walking skeleton (a thin end-to-end slice), then features. Each milestone ends deployed and green in CI (except M0, which is throwaway).

## M0: Spike: network feasibility on Render (throwaway)

A minimal Docker Fastify app on Render's free plan, in Virginia. Pass/fail checks:

1. A Docker web service deploys on the free plan.
2. `tracepath` or `traceroute -U -n` returns at least 5 Responding Hops to 3 public targets.
3. SSE events arrive unbuffered through Render's proxy, and a 15 s heartbeat keeps the stream open for 60 s or more.
4. Globalping `mtr` accepts an IP-literal target. Globalping `http` accepts an IP target with `request.host`, reuses a Probe through `locations: <measurementId>`, and does or doesn't follow redirects (OQ-1).
5. With GeoLite2 City + ASN loaded, the process stays under about 300 MB of memory.
6. Check the `X-Forwarded-For` format behind Render's proxy.

**Done when:** results are recorded in `docs/spikes/0001-render-network-feasibility.md`, and ADR-0002 and ADR-0003, the api and security docs are updated if any check fails.

## M1: Walking skeleton

- npm workspaces (`apps/web`, `apps/api`, `packages/contracts`), strict TS, ESLint, Vitest.
- An API with `GET /health`, Zod config loading, pino and the problem+json handler. A web app with a config loader, the warm-up call and an empty layout.
- `render.yaml` (static site + Docker web service), CI workflow, "deploy after CI passes".

**Done when:** both services are live on Render, the web app shows the API health, and CI passes on a PR.

## M2: Target, DNS and IP policy

`target/`, `ip-policy/` and `dns/` modules with the full unit tests from [testing.md](./testing.md) §2.

**Done when:** every rule in [security.md](./security.md) §3–4 is tested.

## M3: Trace lifecycle with the fake source

- `store/`, `traces/` (the Phase state machine), `limits/`, and the endpoints `POST`/`GET`/`DELETE /traces` and `/events` (SSE).
- `FakeTraceSource` plays back fixtures. OpenAPI is served at `/api/docs`.

**Done when:** the integration tests cover the success path, a warning-only path, every failure, cancellation, timeout and SSE catch-up on reconnect.

## M4: Globalping Trace Source

`GlobalpingTraceSource` (mtr + http on the same Probe, Probe chosen by the Viewer's country, then `DEFAULT_PROBE_LOCATION`, polling with ETag, abort). Recorded fixtures, contract tests, and the live smoke script.

**Done when:** the deployed API produces a real `ready` Trace for example.com.

## M5: Enrichment and Viewer Location

The Docker build step that downloads GeoLite2, `enrichment/` (lookup, plausibility, placement), the `/viewer-location` endpoint, and the weekly refresh workflow.

**Done when:** Hops arrive enriched with placement reasons, and the refresh workflow has run once.

## M6: Frontend: trace flow without the globe

- CDK + Tailwind UI primitives.
- URL form (browser-side rules), `TraceStore`, the SSE client checked against the Zod schemas, phase indicator, trace summary, hop list, Warnings, failures.

**Done when:** the whole flow works with the hop list only. This is also the no-WebGL fallback (FR-27).

## M7: Globe

The `GlobeViewComponent` wrapper around globe.gl, marker and arc mappers, the hop popup, linking between the hop list and the globe, Viewer Location (opt-in), and the dashed arcs over Unplaced Hops.

**Done when:** FR-15 to FR-18 and FR-24 to FR-26 are met.

## M8: Replay

The pure replay engine, the packet layer, controls (play/pause, restart, speed), and the reduced-motion behaviour.

**Done when:** FR-19 to FR-23 are met.

## M9: Polish and hardening

Mobile bottom sheet, the About & privacy panel, NGXUI decorative touches, accessibility pass (axe in Playwright), Playwright end-to-end tests, the security header review, and a dependency audit.

## M10: Documentation and launch

README (what, why, screenshots or GIF, architecture diagram), `docs/deployment.md` (Render setup, secrets, deploy hook, GeoLite2 account), API docs link, a known-limitations section.

## Optional: Local Trace Source (only if M0 check 2 passes)

`LocalTraceSource` (traceroute parser, pinned HTTP client, server Origin), selected with `TRACE_SOURCE=local`. Can be built at any point after M4.

## After the MVP (not committed)

A Probe location picker for the Viewer, comparing several Origins, IPv6, more measurement types (DNS from the Probe, TLS details), and a light theme.
