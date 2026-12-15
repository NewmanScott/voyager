# Product requirements

Terms in **bold** are defined in [`GLOSSARY.md`](../../GLOSSARY.md). Decisions are recorded in [`docs/adr/`](../adr/).

## 1. Purpose

Voyager is a portfolio project. A Viewer submits a public website URL, and Voyager measures the network Route from an Origin to that site. It shows the Route on an interactive 3D globe, together with DNS, latency, network ownership and HTTP information.

The goal is a polished, technically honest experience that shows frontend architecture, backend engineering, networking knowledge, third-party integration, security awareness, testing and cloud deployment.

## 2. Principles

1. **Never fabricate.** Hops, locations and timings are shown only when measured or looked up. Missing data is shown as missing, with a reason.
2. **Name the vantage point.** Every Trace states its Origin. Viewer Location is never presented as, or connected to, the Origin.
3. **Replay, not capture.** The animation is a Replay of measured data and is labelled that way.
4. **Fail softly.** A Trace becomes `failed` only when there is nothing honest to show. Everything else is a Warning.

## 3. Users

- **Primary:** the curious visitor: anyone who wonders how their request travels across the internet. They type a site they know, watch the Route appear, and want to understand what they see. Usually on desktop, for a few minutes.
- **Secondary:** recruiters and engineers reviewing the project as a portfolio piece, and the author demonstrating it in interviews. They come to the same screen as the curious visitor.

## 4. Scope

### In scope (MVP)

- Submitting a single URL, checking it, and measuring it as one Trace.
- DNS resolution (IPv4 traced; A, AAAA and CNAME shown).
- Route discovery through the configured Trace Source (Globalping `mtr` by default).
- Enrichment: city, country, ASN and network owner for each Responding Hop, plus the latency vs location check.
- An HTTP Check from the same Origin.
- An interactive globe with Placed Hops, arcs, Replay and popups for Hops.
- A hop list covering every Hop.
- Opt-in Viewer Location.
- A Walkthrough of each Trace: Lessons that explain it with its own measured numbers (#59).
- Live progress over SSE, a cold-start warm-up, Warnings and failures.
- Deployment to Render's free tier with CI/CD.

### Out of scope (MVP)

- IPv6 tracing.
- The return route.
- Letting the Viewer choose the Probe location, or comparing several Origins (first follow-up).
- Accounts, history, saved preferences, any database.
- Light theme, and a fully designed mobile layout.
- TCP or ICMP traceroute modes.

## 5. Functional requirements

### 5.1 URL entry

- **FR-1:** The Viewer can enter a URL and submit it. A bare hostname gets `https://` added.
- **FR-2:** Invalid URLs are rejected in the browser with a specific message. The server always checks again ([security.md](./security.md) §3).
- **FR-3:** Submitting while a Trace is running cancels that Trace and starts the new one. Only one Trace is shown at a time.
- **FR-4:** Submit is disabled, with the label "Waking measurement server…", until `GET /health` succeeds after the page loads.

### 5.2 Progress

- **FR-5:** The UI shows the current Phase: `resolving` → `tracing` → `enriching` → `ready`, or `failed`. The client has its own `idle` state before any submission.
- **FR-6:** During `tracing`, each Hop appears in the hop list as soon as it's discovered, and as a faint marker once it is Placed.
- **FR-7:** Phase changes are announced to assistive technology.
- **FR-8:** A `failed` Trace shows a short explanation of its failure code and an action ("Try another URL", "Try again in N s").
- **FR-9:** A `ready` Trace shows its Warnings as small notices that don't block anything.

### 5.3 Trace summary panel

- **FR-10:** The panel shows:
  - Target URL and hostname;
  - Destination IP, its ASN and network owner, and its approximate location;
  - all resolved A/AAAA/CNAME records with TTLs, labelled "Resolved by Voyager API (us-east)", with the traced IP marked;
  - the Origin (Probe city, country, ASN and network, or "Voyager API server");
  - the Hop count (total, responding, silent, internal);
  - total RTT, which is the average RTT at the last Responding Hop, labelled "to destination" only if the Destination was reached;
  - HTTP Check status code, total time and the timing breakdown where available.

### 5.4 Hop list

- **FR-11:** Every Hop is listed in TTL order, with its kind (Responding, Silent or Internal).
- **FR-12:** Each row shows the hop number, IP or "Internal hop" or "No response", hostname, ASN, city/country, average RTT and loss %.
- **FR-13:** Unplaced Hops carry a marker with the reason: no location, country only, or implausible location.
- **FR-14:** Hovering a row highlights its globe marker. Clicking or pressing Enter focuses the globe on the Hop and opens its popup. The list is fully usable by keyboard.

### 5.5 Globe

- **FR-15:** The globe shows:
  - the Origin and the Destination, with distinct marker shapes;
  - Placed Hops as markers, coloured by cumulative RTT on a single-hue scale;
  - arcs connecting consecutive Placed markers, dashed where Unplaced Hops sit between them, with a label such as "2 hops not shown";
  - the country of each Hop located only to a country, shaded, one shading per country, labelled such as "Hop 4–6: somewhere in Sweden (country only)" (runs of consecutive Hops written as a range, others joined with commas, as in "Hop 2, 4–6"). A country too small to have a shape at the globe's scale (such as Singapore or Malta) is not shaded. Clicking a shaded country opens a list of its Hops; picking one opens that Hop's popup (FR-17) there (#45);
  - Viewer Location as a distinct marker, with no connecting line, and the tooltip "You (not the trace origin)".
- **FR-16:** The Viewer can rotate (drag) and zoom (wheel, pinch, + and − buttons).
- **FR-17:** Clicking a marker opens a popup attached to it with the fields from FR-12, RTT min/avg/max and the placement reason. The popup of a Hop in a shaded country (FR-15) is attached to that country: where it was clicked, or, when the Hop is picked in the hop list, at a fixed point inside the country (Natural Earth's label point). Nothing is drawn at that point: it only says where the popup opens. Only one popup is open at a time, and Escape or clicking outside closes it.
- **FR-18:** Hop locations are always labelled "approximate".

### 5.6 Replay

- **FR-19:** When the Trace reaches `ready`, Replay starts: packet markers travel the Route from the Origin to the Destination.
- **FR-20:** Each segment's duration is proportional to `max(ΔRTT, floor)`, with ΔRTT taken from the minimum RTT. Negative ΔRTT is clamped to the floor.
- **FR-21:** Arcs stay drawn after packets pass. Replay loops, with a short pause at the Destination.
- **FR-22:** Controls: play/pause, restart, and a speed setting from 0.25× to 4×, default 1×.
- **FR-23:** If reduced motion is preferred, Replay starts paused.

### 5.7 Viewer Location

- **FR-24:** No location prompt appears when the page loads. A "Show my location" control asks for browser geolocation. It sits in a "Your location" panel after the Replay controls, with the hint "For reference only. The Route is measured from a Probe, not from your device." A line under the control says what was found, and names the marker, which a touch screen can't hover for its tooltip: "Finding your location…" while it looks, then "Shown as the blue ring, from your browser, to about 10 km." (never less than 10 km, the rounding's own accuracy). Once found, the camera turns to the Viewer Location; with a Route drawn, it frames the Route and the Viewer Location together instead, so the Route stays in view.
- **FR-25:** If the browser denies or can't provide a location, Voyager uses `GET /viewer-location` (country or city from the Viewer's IP). A city is marked and named: "Shown as the blue ring, near London, GB, from your IP address (approximate)." A country alone has no marker, so the line itself says it is not the Origin: "You (not the trace origin): somewhere in Bhutan". If that also fails, it shows "Location unavailable" and everything else carries on.
- **FR-26:** Coordinates are rounded to about 0.1° (roughly 10 km) before they are drawn. They are never sent to the API and never stored.

### 5.8 Fallbacks and information

- **FR-27:** Without WebGL, the globe is replaced by the hop list and a static 2D route summary, and Replay controls are hidden.
- **FR-28:** On narrow screens the globe stays full-screen and the panels become a bottom sheet.
- **FR-29:** An "About & privacy" panel explains:
  - the route is measured from a Probe, not from the Viewer's device;
  - the animation is a Replay;
  - locations are approximate;
  - Globalping measurement results are public;
  - attribution for GeoLite2.

### 5.9 Walkthrough

The Walkthrough (#59) explains a Trace the Viewer ran, Lesson by Lesson, in the order of what happens when the Target is opened. Each Lesson uses this Trace's own numbers and says nothing the Trace did not measure. Built so far: the URL and Path Lessons (#60), the DNS Lesson (#61), the Round trips Lesson (#62), the Silent hops and Networks Lessons (#63) and the HTTP Lesson (#64); Limits follows (#65).

- **FR-30:** Once the API has accepted the Target, a "Walk through this Trace" button appears directly under the globe and the Replay controls (after the route text without WebGL), after a one-line lead saying what a Walkthrough is ("A Walkthrough explains this Trace Lesson by Lesson, with its own measured numbers.", the button's description). It never opens the Walkthrough by itself. A Target refused before its Trace starts has no Walkthrough. A failed Trace has one only when its failure is about the Target or the Route (FR-40): DNS_NO_RESULT, DNS_FAILURE and NO_IPV4 keep the URL Lesson and add a Lesson on why, and TRACE_TIMEOUT, which comes before any Hop has arrived, keeps the Lessons whose data did arrive (the URL Lesson, and the DNS Lesson if the DNS result arrived). TRACE_SOURCE_UNAVAILABLE, BLOCKED_DESTINATION, INTERNAL, and a failure with no code (the connection to the API lost, or an event it could not read) give no Walkthrough and no entry point, and close one that is open.
- **FR-31:** Opening it shows the Walkthrough panel in the button's place, at the first ready Lesson: a rail visibly titled "Lessons" lists the Lessons in order as buttons, the current one marked (`aria-current="step"`); a Lesson still waiting for data is dimmed with its reason ("waiting for the Route", "waiting for locations") and can't be selected, and a Lesson whose data the Trace lacks is not listed. A ready Lesson can be jumped to from the rail. Under it: the Lesson's heading, the panel's most prominent text, who measured it ("Measured by the Probe: <Origin label>"; nothing until the Origin is known, or for a Lesson with no measurement), what happened in this Trace, a closed "How it works" disclosure, and Back and Next buttons named after the Lesson they go to ("Next: Path"), which pass over waiting Lessons. Next is disabled while only waiting Lessons follow, and becomes "Done", which closes the Walkthrough, when no Lesson follows. Changing Lesson moves focus to its heading, first bringing the panel into view (smoothly, unless the Viewer prefers reduced motion) when the heading is out of view. "Close the Walkthrough", a quiet button, puts the entry button back and focuses it; so does "Done". A new Trace closes and resets it.
- **FR-32:** The **URL** Lesson shows the Target's scheme, hostname and path, each with what it is for, and says DNS looks up the hostname while the path travels only inside the HTTP request. For an IP-literal Target it says the hostname is already an IP address, so no DNS lookup was needed.
- **FR-33:** The **Path** Lesson explains how traceroute finds Hops by raising the TTL, with this Route's Hop count ("So far the Probe has found 2 Hops on the way to 93.184.215.14." while tracing, filling in as Hops arrive; "The Probe found 6 Hops…" once tracing is over) and where it ended ("The Destination answered at Hop 6.", or that it did not answer and where the Route ends). It waits for the first Hop, and is left out of a finished Trace with no Hops. Measured by the Probe, named by the Origin label (or the Voyager server when it traced the Route itself). Opening it opens the Destination Hop's popup the way picking that Hop does: on the globe at its marker, or under its row in the hop list (the row marked as selected) without WebGL or a marker. Opening it never scrolls the page away from the Lesson: when the popup is in the hop list, the Lesson says so ("Hop 6 has no marker on the globe.", with a globe) and offers "Show Hop 6 in the hop list", which scrolls to the row and focuses its Hop button. It does not touch the Replay.
- **FR-34:** The Trace summary has an "Explain the Path" link that opens the Walkthrough at the Path Lesson, bringing the panel into view before focusing its heading (FR-31), shown only when that Lesson is ready.
- **FR-35:** The **DNS** Lesson comes between the URL and Path Lessons. It lists the DNS answer row by row: the hostname, each CNAME alias in chain order ("<name> is an alias for this name."), then every A and AAAA record with its TTL where the answer carried one (CNAME records carry none), the A record that became the Destination marked, AAAA records noted as not traced (Voyager traces IPv4 only). What happened gives the lookup time ("had the answer in 14 ms"), the alias chain, how many A and AAAA records were found and which A record became the Destination ("the first it may trace" when there are several), the Destination record's TTL, and that the Voyager server asked, not the Probe that traces the Route, so a Probe elsewhere could have been given a different address (when the Voyager server traced the Route itself, it says it did both). Looked up by the Voyager server, named by the resolver label ("Looked up by the Voyager server: Voyager API (us-east)"), shown as soon as the DNS result is. It waits ("waiting for the DNS lookup") until the DNS result arrives, is left out for an IP-literal Target and of a finished Trace with no DNS result, and opens no Hop. The DNS panel has an "Explain DNS" link that opens the Walkthrough at the DNS Lesson, as "Explain the Path" does (FR-34), shown only when that Lesson is ready.
- **FR-36:** The **Round trips** Lesson waits ("waiting for locations") while the Trace runs, is ready at `ready`, and is left out of a failed Trace or one with no Responding Hop. Measured by the Probe (or the Voyager server when it traced the Route itself). It gives the fastest, average and slowest round trip of the Destination Hop, or of the last Hop that answered when the Destination did not, and explains min/avg/max and the speed of light in fibre. It then does the sum for the Placed Hop farthest from the Origin: its great-circle distance from the Origin's point ("about 16,500 km", to 100 km, or 10 km under 1,000 km), the shortest possible round trip at 200 km per ms (the plausibility rule's figure; whole ms, a tenth under 10 ms), and the fastest round trip the Probe measured, also laid out as two bars to one scale. Opening it opens that Hop's popup as the Path Lesson does (FR-33). When a Hop's location was rejected as an Implausible Location, has a point, and is farther from the Origin's point than its fastest round trip allows, the first such Hop is shown as the counter-example: where the database placed it, the shortest possible round trip, the faster one measured, and that it is therefore not drawn. Without an Origin point or a Placed Hop the Lesson keeps the round-trip explanation and drops the sum, and focuses no Hop.
- **FR-37:** The **Silent hops** Lesson counts this Route's Silent and Internal Hops ("Of the 6 Hops the Probe found, 1 was Silent and 2 were Internal."; "…the Probe has found so far…" while tracing), and explains why a Hop stays quiet (replies to expired packets are rate-limited or filtered) and why Internal Hops have private addresses that Voyager hides. It names the first Hop that lost replies (a Silent Hop, or a Responding Hop with loss above 0 %) with a later Hop that answered, and says the packets passed through it, so its loss was harmless; a finished Route that ends in Silent Hops gets a sentence saying traceroute cannot tell whether the packets were dropped there or only went unanswered. It is ready once the first Silent or Internal Hop arrives, waits for the Route while Hops may still arrive, and is left out of a Route with neither. Measured by the Probe. Opening it opens the first Silent or Internal Hop's popup, as FR-33 does for the Path Lesson (in the hop list, as such a Hop has no marker). While it is ready, Silent rows in the hop list have an "Explain silent hops" link and Internal rows "Explain internal hops"; each opens this Lesson as its rail button does, bringing the panel into view before focusing its heading (FR-31), without opening the clicked row's popup. Ordinary rows have no link.
- **FR-38:** The **Networks** Lesson lists the networks the Route passed through, in order: the first answering network, then each Hop where the ASN changes, each named "Organisation (AS123)" or "AS123" alone, with how many times the Route was handed from one network to the next, and explains autonomous systems, BGP and how networks hand packets over. Changes are counted by ASN only, across Responding Hops with a known ASN, passing over Silent and Internal Hops and Hops with none. A Route in one network gets the Lesson saying so. It waits ("waiting for network names") while the Trace runs, as ASNs come from Enrichment, and is left out when no Responding Hop has an ASN. Measured by the Probe. Opening it opens the first Hop where the ASN changes (none for a Route in one network). While it is ready, each row where the ASN changes has an "Explain the network change" link that opens this Lesson in the same way (FR-37).
- **FR-39:** The **HTTP** Lesson (#64) waits for the HTTP Check while the Trace runs ("waiting for the HTTP Check"), is left out of a finished Trace with none, is measured by the Probe and focuses no Hop. For a check that got a response it shows a waterfall bar to scale, captioned "Where the N ms went" (N the sum of its parts): TCP, TLS, waiting for first byte and download, a part the Probe did not measure left out, and the check's DNS time never drawn (the Probe is given the Destination IP). A list under the bar gives each part in ms and is the bar's text equivalent. A tick marks one round trip (the Destination Hop's average RTT, to 0.1 ms, listed as "One round trip"), and the Lesson says "The TCP handshake took 4 ms, about one round trip, matching the 3.6 ms the traceroute measured to the Destination." ("about N round trips of the M ms…", without "matching", when TCP rounds to more) and "The TLS handshake took 12 ms, about 3 round trips." (rounded, at least one; never a TLS version). The tick, the comparison and the TLS round trips are left out when the Destination was not reached or the Trace has HOST_OVERRIDE_UNSUPPORTED; TCP and TLS are then given in ms only. An http Target with no TLS time is told there was no TLS handshake because http is not encrypted. It explains the status code by its class, a redirect with its address (shown, not followed), and the protocol (or that the Probe did not report it). A check that failed or timed out gets a short version with no waterfall: the HTTP Check panel's outcome and what it means. The HTTP Check panel has an "Explain the HTTP Check" link that opens the Walkthrough at this Lesson, as FR-34 does for the Path, shown only when the Lesson is ready.
- **FR-40:** The **Limits** Lesson (#65) comes last. It waits ("waiting for the Trace to finish") while the Trace runs, is ready at `ready`, and is left out of a failed Trace. It has no "measured by" line and opens no Hop. It says what this Trace cannot show: it was measured from one place ("This Trace was measured from one place: the Probe, <Origin label>.", or the Voyager server when it traced the Route itself), and from another Origin the Route, its Hops and its round trips could differ; traceroute sees only the way out, the answers came back by a return path that may not be the Route shown, and every round trip includes it; the Replay is a reconstruction that moves markers in proportion to the measured round-trip times, with no packet captured or followed. When Enrichment found the Destination anycast, it adds that the Destination is announced from many locations at once and the nearest answered, so it has no one location and is not placed. A failed Trace's own Lesson takes the DNS Lesson's place, after the URL Lesson, looked up by the Voyager server ("Looked up by the Voyager server", without a resolver label, as a failed lookup sends no DNS result) and opening no Hop: DNS_NO_RESULT gets the **DNS** Lesson "Why the name has no address" (the answer held no address: the name does not exist, has no A or AAAA record, or is an alias that leads nowhere, so no Route was traced); DNS_FAILURE gets "Why the DNS lookup failed" (the resolver errored or did not answer in time, often temporary); NO_IPV4 gets the **IPv4 and IPv6** Lesson (only IPv6 addresses, and Voyager traces IPv4 only), whose "How it works" explains the two address families.

## 6. Phase model

| Phase | Entered when | Leaves to |
|---|---|---|
| `resolving` | `POST /traces` is accepted | `tracing`, `failed` |
| `tracing` | A Destination IP has been chosen; the route measurement and HTTP Check start | `enriching`, `failed` |
| `enriching` | The route measurement finishes | `ready` |
| `ready` | Enrichment and the HTTP Check have both settled | (end) |
| `failed` | A failure condition is met ([api.md](./api.md) §5) | (end) |

Cancelling (`DELETE`) ends a Trace without a further event and frees its concurrency slot.

## 7. Non-functional requirements

- **NFR-1 Responsiveness:** the first SSE `phase` event arrives within 2 s of a warm API. A typical Trace reaches `ready` in 10–40 s, and never takes longer than 60 s.
- **NFR-2 Cold start:** a cold start of about 1 minute is acceptable and is always communicated (FR-4).
- **NFR-3 Cost:** the project runs entirely on free tiers (Render, Globalping with token, GeoLite2, GitHub Actions).
- **NFR-4 Accessibility:** WCAG 2.2 AA for everything outside the globe. The hop list provides the same information as the globe.
- **NFR-5 Browsers:** the latest two versions of Chrome, Firefox, Safari and Edge.

## 8. Open questions

- **OQ-1:** Globalping's `http` measurement probably doesn't follow redirects. The MVP shows the redirect status and `Location` without following it (to be confirmed in the spike).
- **OQ-2:** The default Probe location when the Viewer's country is unknown, or has no Probe, is configured as `DEFAULT_PROBE_LOCATION`. The value is `"Virginia+US"`, matching the API region (confirmed in the spike; `"Virginia, US"` matches no Probe).
