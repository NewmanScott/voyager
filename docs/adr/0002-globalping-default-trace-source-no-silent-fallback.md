# Globalping is the default Trace Source; Trace Sources never fall back silently

The brief proposed running traceroute on our server and falling back to an external API. Render documents no ICMP or raw-socket access (raw sockets are what ICMP and TCP traceroute need), so only unprivileged UDP `traceroute`/`tracepath` might work. Nobody can know until it runs on a deployed instance. Globalping (free, 500 tests/hour with a token) offers `mtr` with ASN per hop and is known to work, so it is the default. Both sources implement one `TraceSource` interface. The local source is switched on by configuration only if the spike proves it works.

A Trace never falls back from one source to another, because that would silently change its Origin and misrepresent the Route. If the configured source fails, the Trace fails and says why.

## Considered Options

- Local traceroute as the main source: blocked by unknown network restrictions on Render.
- RIPE Atlas: a one-time grant of 50k credits, too little for a public app unless we host a probe.
