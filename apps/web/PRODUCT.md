# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the curious visitor.** Anyone who wonders how their request actually travels across the internet. They type a site they know, watch the Route appear, and want to understand what they see: where it went, how far, how long each leg took, and who runs the networks on the way. Usually on desktop, for a few minutes.
- **Also served:** recruiters and engineers reviewing the project as a portfolio piece, and the author demonstrating it in interviews. They judge the craft, but they come to the same screen as the curious visitor.

(Confirmed 2026-12-14. `docs/spec/product-requirements.md` §3 says the same.)

## Product Purpose

Voyager is a visualization tool. A Viewer submits a public website URL. Voyager measures the network Route from an Origin (a Globalping Probe) to that site, and shows it on an interactive 3D globe together with DNS, latency, network ownership and an HTTP Check. Success means a visitor leaves understanding something true about the path their traffic takes, and as many Hops as honestly possible are drawn on the globe.

## Positioning

A live, real measurement, not an illustration. Every Hop, location and timing comes from a measurement or a lookup, and each location is checked against the measured latency (the plausibility check). What can't be placed honestly is shown as missing, with the reason.

## Operating Context

- A single page: URL entry, live progress over SSE (`resolving` → `tracing` → `enriching` → `ready`), the globe with Replay, a Trace summary panel and a hop list.
- The API runs on Render's free tier, so the first visit may wait about a minute for a cold start, and this is always shown ("Waking measurement server…").
- A typical Trace takes 10–40 s and never more than 60 s.

## Capabilities and Constraints

- IPv4 tracing only, one Trace at a time, the outbound route only. The Viewer can't choose the Probe location yet.
- Location sources, in order: RIPE IPmap, the city code in a Hop's hostname, then GeoLite2. Locations are always labelled approximate.
- No accounts, history or database.
- **Dark theme only.** A light theme is out of scope.
- **Desktop first.** On narrow screens the globe stays full screen and the panels become a bottom sheet. A fully designed mobile layout is out of scope.
- Without WebGL, the globe is replaced by the hop list and a static 2D route summary.
- Domain terms come from `GLOSSARY.md` at the repo root (Hop, Route, Origin, Probe, Destination, Placed and Unplaced, Replay, Viewer, and so on). Copy uses them. "Router" is avoided.

## Brand Commitments

- The name "Voyager". There is no logo, wordmark, colour or tagline commitment yet: identity is open.
- **Voice: plain and honest.** Short, precise copy. It says what is approximate or missing, and never hypes.

## Evidence on Hand

- The live site: https://voyager-web-4pqe.onrender.com
- Real recorded Traces in `packages/contracts/fixtures/recordings/`.
- No testimonials, usage numbers or press. Don't invent any.

## Product Principles

1. **Never fabricate.** Hops, locations and timings are shown only when measured or looked up. Missing data is shown as missing, with a reason.
2. **Name the vantage point.** Every Trace states its Origin. Viewer Location is never presented as, or connected to, the Origin.
3. **Replay, not capture.** The animation is a Replay of measured data and is labelled that way.
4. **Fail softly.** A Trace fails only when there is nothing honest to show. Everything else is a Warning.
5. **The globe is the hero.** The globe stays the centre of the page, and the panels support it.

## Accessibility & Inclusion

- WCAG 2.2 AA for everything outside the globe. The hop list carries the same information as the globe, and is fully usable by keyboard.
- Phase changes are announced to assistive technology.
- When reduced motion is preferred, Replay starts paused.
