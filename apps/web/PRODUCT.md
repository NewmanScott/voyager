# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary: the curious visitor.** Anyone who wonders how their request actually travels across the internet. They type a site they know, watch the Route appear, and want to understand what they see: where it went, how far, how long each leg took, and who runs the networks on the way. Usually on desktop, for a few minutes.
- **Also served:** recruiters and engineers reviewing the project as a portfolio piece, and the author demonstrating it in interviews. They judge the craft, but they come to the same screen as the curious visitor.

(Confirmed 2026-12-14. `docs/spec/product-requirements.md` §3 says the same.)

## Product Purpose

Voyager is a visualization and learning tool. A Viewer submits a public website URL. Voyager measures the network Route from an Origin (a Globalping Probe) to that site, and shows it on an interactive 3D globe together with DNS, latency, network ownership and an HTTP Check. A Walkthrough then explains, Lesson by Lesson, what happens when that site is opened (the URL, DNS, the path the packets travel, then the HTTP request and response), using this Trace's own measured numbers. Success means a visitor leaves understanding something true about the path their traffic takes and why the numbers are what they are, and as many Hops as honestly possible are drawn on the globe.

(Learning goal confirmed 2026-12-14 in the Walkthrough grilling.)

## Positioning

A live, real measurement, not an illustration. Every Hop, location and timing comes from a measurement or a lookup, and each location is checked against the measured latency (the plausibility check). What can't be placed honestly is shown as missing, with the reason.

## Operating Context

- A single page, a dark console: the globe with Replay fills the screen beside one docked panel, which holds the URL entry, live progress over SSE (`resolving` → `tracing` → `enriching` → `ready`), and tabs for the Trace summary, the Walkthrough, the hop list, and the HTTP Check with DNS. On a wide screen the page never scrolls; the panel does.
- The Walkthrough is reached from a "Walk through this Trace" entry point, shown as soon as its first Lesson has data (during `tracing`), and from "Explain" links on the DNS panel, the HTTP Check panel, the Trace summary, the first row of each run of Silent or Internal hop rows and hop rows where the ASN changes. It never opens itself. Lessons fill in progressively while the Trace runs; the wait is when most teaching happens.
- The API runs on Render's free tier, so the first visit may wait about a minute for a cold start, and this is always shown ("Waking measurement server…").
- A typical Trace takes 10–40 s and never more than 60 s.

## Capabilities and Constraints

- IPv4 tracing only, one Trace at a time, the outbound route only. The Viewer can't choose the Probe location yet.
- Location sources, in order: RIPE IPmap, the city code in a Hop's hostname, then GeoLite2. Locations are always labelled approximate.
- No accounts, history or database.
- **Dark theme only.** A light theme is out of scope.
- **Desktop first.** On narrow screens the globe stays full screen and the panel becomes a bottom sheet, with the Hop strip just above it (FR-28).
- Without WebGL, the globe is replaced by the hop list and a static 2D route summary.
- The Walkthrough explains the Trace the Viewer ran, whatever Trace Source measured it (a Trace that failed over its Target or Route shows its error box first, then gets the Lessons for what did happen and one on why, ending on "Try another URL"; an outage or a server error gets no Walkthrough); there is no prepared example Walkthrough. Lesson text is hand-written and filled with the Trace's numbers; nothing is generated, and nothing is explained that the Trace did not measure (for example, no TLS version, which is not kept). Each Lesson names who measured it: DNS is resolved by the Voyager server, the Route and the HTTP Check by the Probe (or the Voyager server when it traced the Route itself); Limits says it is about the Trace as a whole. Amber marks selection and focus only; measured data is drawn in its own colours.
- Domain terms come from `GLOSSARY.md` at the repo root (Hop, Route, Origin, Probe, Destination, Placed and Unplaced, Replay, Viewer, Walkthrough, Lesson, and so on). Copy uses them. "Router" is avoided.

## Brand Commitments

- The name "Voyager". There is no logo, wordmark, colour or tagline commitment yet: identity is open.
- **Voice: plain and honest.** Short, precise copy. It says what is approximate or missing, and never hypes.

## Evidence on Hand

- The live site: https://voyager-web-4pqe.onrender.com
- Real recorded Traces in `packages/contracts/fixtures/recordings/`.
- No testimonials, usage numbers or press. Don't invent any.

## Product Principles

1. **Never fabricate.** Hops, locations and timings are shown only when measured or looked up. Missing data is shown as missing, with a reason.
2. **Name the vantage point.** Every Trace states its Origin and why it was measured from there. Voyager never asks for or shows where the Viewer is (#86).
3. **Replay, not capture.** The animation is a Replay of measured data and is labelled that way.
4. **Fail softly.** A Trace fails only when there is nothing honest to show. Everything else is a Warning.
5. **The globe is the hero.** The globe stays the centre of the page, and the panels support it. The Walkthrough is a supporting panel, not a separate page.
6. **Teach with this Trace's numbers.** Every explanation is anchored in what this Trace measured ("the TCP handshake took 4 ms, about one round trip"), never generic text. A Lesson whose data is missing is left out.

## Accessibility & Inclusion

- WCAG 2.2 AA for everything outside the globe. The hop list carries the same information as the globe, and is fully usable by keyboard.
- Phase changes are announced to assistive technology.
- When reduced motion is preferred, Replay starts paused.
- The Walkthrough works without WebGL: a Lesson's focus lands on the hop list row instead of the globe.
