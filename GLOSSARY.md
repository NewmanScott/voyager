# Voyager

Voyager discovers the network route from a measurement origin to a public website and replays that route on an interactive globe. It visualises a measured trace; it does not capture or follow real packets.

## Measurement

**Target**:
The public website URL a Viewer submits for measurement.
_Avoid_: Site, input, request

**Destination**:
The single IP address, resolved from the Target's hostname, that a Trace is run against. The **Destination Hop** is the Responding Hop whose IP is the Destination's.
_Avoid_: Server, endpoint, host

**Trace**:
One end-to-end measurement of a Target: DNS resolution, route discovery, enrichment and the HTTP check, with its results. Lives only in memory and expires shortly after completion.
_Avoid_: Job, scan, lookup, session

**Phase**:
The stage a Trace is in: `resolving`, `tracing`, `enriching`, `ready` or `failed`.
_Avoid_: Status, step, state

**Trace Source**:
The mechanism that discovers the hops of a Trace: an external measurement network (Globalping), a local traceroute, or, in development and tests only, the fake that plays back a Recording. Exactly one is configured; there is never a fallback.
_Avoid_: Provider, backend, engine

**Recording**:
A Trace Source run written down in advance (Origin, Route, HTTP Check) that the fake Trace Source plays back. Never shown as a real measurement.
_Avoid_: Fixture (for the run itself), mock, sample

**Warning**:
A non-fatal problem recorded on a `ready` Trace, such as the Destination not being reached or the HTTP Check failing.
_Avoid_: Error, partial failure

**Origin**:
The network location a Trace is measured from: a Globalping Probe, or the API server when it traces locally. Every Trace records its Origin.
_Avoid_: Source, start point, user location

**Probe**:
A machine in an external measurement network that runs a Trace on Voyager's behalf.
_Avoid_: Agent, node, sensor

**HTTP Check**:
A single HTTP request to the Target, made during a Trace, that records the response status and timing.
_Avoid_: Ping, health check, fetch

**Delegation Path**:
The name servers a Probe asked in turn, from a root server to the Target's authoritative name server, to resolve the Target's hostname, each with the time its answer took. Every reply but the last is a **Referral** (a server pointing to the servers one level down); the last is the **Answer**. It explains how a name is found; the Destination still comes from the Voyager server's own lookup. A name server is drawn on the globe only when its reply gave its address and that address is placed as a Hop's would be; it is never on the Route, and the packet never passes it.
_Avoid_: DNS journey, lookup chain, DNS trace

**Referral**:
A reply on a Delegation Path where a name server doesn't know the answer and points to the name servers for the zone one level down (the root to `com.`, `com.` to `example.com.`).
_Avoid_: Hop, redirect

**Answer**:
The last reply on a Delegation Path: the authoritative name server's reply for the Target's hostname. When the reply is an alias (a CNAME) for another name, the Delegation Path ends there; the other name's own servers aren't asked.
_Avoid_: Response, result

**Trace Summary**:
The totals of a finished Route: Hop counts by kind, whether the Destination answered, and the total round-trip time.
_Avoid_: Stats, result, report

## Route

**Route**:
The ordered list of Hops from the Origin to the Destination, outbound only.
_Avoid_: Path, trace (for the list itself)

**Hop**:
One TTL position in a Route. It is either a Responding Hop, a Silent Hop or an Internal Hop.
_Avoid_: Node, router, step

**Responding Hop**:
A Hop that answered with a public IP address.

**Silent Hop**:
A Hop that did not answer within the probe timeout (`* * *`). It has a position in the Route but no address.
_Avoid_: Dead hop, missing hop, timeout

**Internal Hop**:
A Hop whose address is private or reserved. Its address is redacted and only its latency is shown.
_Avoid_: Private hop, hidden hop

**Round-Trip Time (RTT)**:
How long a packet took to reach a Hop and its answer to come back. Traceroute measures it a few times per Hop, giving the fastest (min), average (avg) and slowest (max).
_Avoid_: Ping, response time

**Time so far**:
The longest average Round-Trip Time of the Hops up to and including a Hop, from the Origin at 0 ms. What a Hop adds is how far it moves the time so far on: a Hop faster than one before it adds nothing, and a Hop with no RTT leaves it as it is.
_Avoid_: cumulative latency, total time

**Autonomous System (AS)**:
A network run by one organisation and known by its number, the ASN, such as a provider, a carrier or a cloud. A Route crosses from one AS to the next where the ASN of its Responding Hops changes.
_Avoid_: ISP (for any AS), provider network

**Enrichment**:
Adding geographic location, ASN and network owner to Responding Hops after discovery.
_Avoid_: Geolocation step, lookup

**Placed Hop**:
A Hop with a city-level location, drawn as a marker on the globe.

**Unplaced Hop**:
A Hop with no credible city-level location. It appears in the hop list but never at a guessed position on the globe. One located only to a country has that whole country shaded instead.
_Avoid_: Unknown hop, interpolated hop

**Placement Source**:
Where a Placed Hop's location came from: RIPE IPmap, the city code in its hostname, or GeoLite2. Sources are tried in order, and the first credible city-level location is used.
_Avoid_: Provider, geo backend

**Carrier**:
A network operator whose Hop hostnames carry a city code in a fixed position, such as Arelion, Cogent or GTT. A Hop is placed from its hostname only for a carrier Voyager knows, using that carrier's own codes where they differ from the IATA or metro code.
_Avoid_: ISP, transit provider, operator

**Anycast**:
An address announced from many places at once, so each Probe reaches the nearest one. It has no single location, so an anycast Destination (and the Destination Hop) is never placed; it is shown as "served from many locations". Only the Destination is labelled anycast: any other Hop that RIPE IPmap calls anycast is placed from its hostname or GeoLite2 instead. A name server on the Delegation Path that RIPE IPmap calls anycast is never placed either; it is shown as "answered by the nearest copy".
_Avoid_: CDN address, multi-location

**Implausible Location**:
An Enrichment location farther from the Reference than the Hop's round-trip time physically allows: a city's point, or, for a location known only to a country, that country's nearest edge. The Hop is treated as an Unplaced Hop.
_Avoid_: Wrong location, bad geo

**Reference**:
Where a Trace's Hops are checked for an Implausible Location from: the Origin's stated location, or, when most Hops RIPE IPmap places are implausible from it, the location of the one with the lowest round-trip time, the **Reference Hop**, with a radius for how far the Probe can be from there. The Origin itself never changes.
_Avoid_: Reference point, corrected Origin

## Viewer

**Viewer**:
The person using Voyager in a browser.
_Avoid_: User, client, visitor

## Visualisation

**Replay**:
The animation that moves a marker along a completed Route's drawn arcs at one steady speed, each arc taking time in proportion to its length (the round-trip times do not set its pace), then loops. It can be paused, restarted and sped up or slowed down.
_Avoid_: Packet capture, live view, simulation

**Hop strip**:
The Route in order along the bottom of the stage, under the globe: an Origin chip, then one chip per Hop, with the Replay controls at its left end. It shares the one selection with the globe and the hop list, and holds the popup of a Hop with no marker.
_Avoid_: Route strip, timeline, breadcrumb

**Chip**:
One stop of the Hop strip: the Origin or one Hop, with its number, its place or quiet label, and its average round-trip time.
_Avoid_: Pill, tag, card

## Learning

**Walkthrough**:
The ordered explanation of one real Trace, following what happens when the Target is opened: the URL, DNS, the path the packets travel, then the HTTP request and response. It is made of Lessons, and each one names who measured it: the Voyager server or the Probe. It explains the Trace the Viewer ran, whatever Trace Source measured it: there is no prepared example Walkthrough.
_Avoid_: Tutorial, tour, guide, steps

**Waterfall**:
The HTTP Lesson's bar of the HTTP Check's time: its measured parts (TCP connect, TLS handshake, waiting for first byte, download) laid end to end, to scale, with the Destination's average Round-Trip Time marked on it.
_Avoid_: Timeline, Gantt chart

**Lesson**:
One concept in a Walkthrough, explained with that Trace's own measured numbers, such as how traceroute finds Hops or what the HTTP Check's TLS time means. A Lesson whose data the Trace lacks is left out, and none claims more than was measured.
_Avoid_: Step, tip, explanation card
