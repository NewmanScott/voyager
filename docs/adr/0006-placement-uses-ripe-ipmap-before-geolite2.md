# Placement uses RIPE IPmap's API before GeoLite2

GeoLite2 places only about 2 of 9 Hops of a live Trace, because backbone Hops come back country-only or with no location ([spike 0002](../spikes/0002-hop-ip-geolocation.md)). RIPE IPmap placed all four example Hop IPs at city level, each backed by RIPE Atlas latency evidence (10–33 km), and its latency engine also says when an address is anycast. So Enrichment asks IPmap first and GeoLite2 second. This changes [ADR-0005](./0005-local-geolite2-refreshed-by-scheduled-redeploy.md)'s "no lookup leaving our server": router and Destination addresses now go to the RIPE NCC. The Viewer's IP never does.

- One batched `GET /v1/locate/all?…&client=voyager` per Trace, made as enrichment starts, retried once after a 5xx, a timeout or a network error, with 2 s per attempt (#104). GeoLite2 is read locally once its answers are in. Answers are cached in memory with an LRU limit.
- An IPmap answer is used only when it has a `latency` contribution, and only if it passes the same plausibility check as GeoLite2. One that fails falls through to GeoLite2. A guess from a hostname alone, or crowdsourced, is not used: these can be stale or wrong.
- Only the Destination can be anycast. When the latency engine finds the Destination anycast, the Destination Hop is never placed, even though IPmap still names a city for it. For any other Hop an anycast answer counts as no IPmap answer, so the hostname step and GeoLite2 can still place it (#49).
- IPmap is best-effort. A failure or timeout never fails a Trace: the Hops are placed with GeoLite2 alone and the Trace gets `IPMAP_UNAVAILABLE`. `IPMAP_ENABLED=false` switches it off with no code deployed.
- The page credits RIPE IPmap, and each Placed Hop says which source placed it.

## Considered Options

- **IPmap's daily dump, loaded locally:** no per-Trace call and no outbound data, but the RIPE NCC terms (cl. 3.5) forbid users to "download, compile, re-distribute or re-Use" the data. That needs the RIPE NCC's written confirmation first. Revisit if they give it.
- **Paid databases** (IPinfo, MaxMind GeoIP2, IP2Location): no published accuracy for infrastructure IPs, and all infer location passively. Not worth paying for.
- **Hostname hints alone:** cheap and local, but Hoiho has no rule for the busiest carrier in the examples. Kept as the next source after IPmap (#44).

## Consequences

The terms make the service best-effort and allow it to be withdrawn at any time (cl. 2.5, 4.3). If it goes, Voyager falls back to today's placement, with `IPMAP_UNAVAILABLE` on every Trace until `IPMAP_ENABLED` is set to `false`.
