# Spike 0001: network feasibility on Render (M0)

Issue: #3. Run on 2026-12-13. Spike code: branch `spike/m0-render`, folder `spikes/m0-render/` (throwaway, not merged).

| # | Check | Result |
|---|-------|--------|
| 1 | A Docker web service deploys on the free plan (Virginia) | **Pass** |
| 2 | `tracepath` / `traceroute -U -n` returns ≥ 5 Responding Hops to 3 public targets | **Fail**: 0–3 Responding Hops, Destination never reached |
| 3 | SSE unbuffered through Render's proxy; a 15 s heartbeat keeps it open ≥ 60 s | **Pass** |
| 4 | Globalping: `mtr` on an IP literal, `http` with `request.host`, Probe reuse, redirects (OQ-1) | **Pass**, with a config fix |
| 5 | GeoLite2 City + ASN loaded, process under ~300 MB | **Pass**: 122 MB RSS |
| 6 | `X-Forwarded-For` format behind Render's proxy | Measured: **`TRUST_PROXY_HOPS` must be 3, not 1** |

## Consequences

- **`LocalTraceSource` is not viable on Render.** #14 is closed as `wontfix`. Globalping stays the only real Trace Source (ADR-0002 updated).
- **`DEFAULT_PROBE_LOCATION` is `Virginia+US`**, not `Virginia, US` (`architecture.md`, OQ-2).
- **`TRUST_PROXY_HOPS` is 3**, not 1 (`architecture.md`, `security.md` §7).
- SSE, the Docker deploy and the GeoLite2 memory budget need no changes to ADR-0004 or ADR-0005.

## 1. Deploy

The Blueprint (one free Docker web service, region Virginia) built and became healthy; `/health` returned the deployed commit SHA.

## 2. Unprivileged traceroute: fail

Both tools *run* without root (`traceroute -U` and `tracepath` are allowed). But the Routes they return are nearly useless. Classified with the IP policy (`security.md` §4), as the API would:

| Target | Tool | Hops answering | **Responding Hops** (public IP) | Destination reached |
|---|---|---|---|---|
| 1.1.1.1 | traceroute | 7 | **2** | no |
| 1.1.1.1 | tracepath | 7 | **2** | no |
| 8.8.8.8 | traceroute | 7 | **3** | no |
| 8.8.8.8 | tracepath | 5 | **1** | no |
| 9.9.9.9 | traceroute | 5 | **1** | no |
| 9.9.9.9 | tracepath | 4 | **0** | no |

The first ~6 hops are Render/AWS internal addresses (`10.0.0.0/8`, `240.0.0.0/4`, `192.0.0.8`), which become Internal Hops. After one or two public hops the Route goes silent: UDP probes past the provider edge get no reply, and no Destination answered.

Compare Globalping from Ashburn to `example.com`: 6 hops, all public, all with an ASN, Destination reached.

> Note: the spike's own `/traceroute/all` endpoint reported `pass: true`, because its counter treated any hop with an address as responding. Counting by the Glossary's definition of Responding Hop (public IP only) gives the table above.

## 3. SSE through the proxy: pass

- Unbuffered: 10 `tick` events sent 1 s apart arrived 0.95–1.01 s apart in `curl`. A browser `EventSource` agreed (minimum gap > 500 ms).
- Heartbeats at 15, 30, 45 and 60 s arrived on time, and the final `done` event arrived at 75 s. The stream stayed open throughout, in `curl` and in the browser.
- The spike sent `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`. Keep both in the real `/events` endpoint, since they were part of the passing setup.

## 4. Globalping: pass

Run unauthenticated with `globalping-check.mjs`.

- **`mtr` accepts an IP-literal target.** `example.com` → `172.66.147.243`, Probe in Ashburn, VA (Oracle, AS31898). Each hop has `resolvedAddress`, `resolvedHostname`, `asn[]` (an array, e.g. `[13335]`), `stats {min,max,avg,loss,…}` and `timings[{rtt}]`.
- **`http` accepts an IP target with `request.host`.** HTTPS `HEAD /` with `host: example.com` → `200`, TLS subject `CN=example.com`, so SNI follows `request.host`. Timings: `total, dns` (null for IP targets)`, tcp, tls, firstByte, download`.
- **Probe reuse through `locations: "<mtr measurement id>"` works.** The `http` measurement ran on the identical Probe.
- **Redirects are not followed (OQ-1 confirmed).** Plain HTTP to `github.com` → `301` with `headers.location = https://github.com/`.

**Config fix:** Globalping's `magic` location does not read a comma as "and". `"Virginia, US"` returns `422 no_probes_found`. Terms are joined with `+`; `Virginia+US`, `Virginia`, `Ashburn`, `US-VA` and `US` all matched. Single country codes (used for the Viewer's country, ADR-0003) work as-is.

## 5. Memory: pass

With GeoLite2 City + ASN open through the `maxmind` package and 2,000 lookups done: RSS **122 MB** (63 MB before loading), heap 11 MB, about 57 MB in array buffers (the `.mmdb` files). That's well within 300 MB and the free plan's 512 MB. GeoLite2 has no city for anycast addresses like `8.8.8.8` (country and ASN only), as expected.

## 6. `X-Forwarded-For`: format measured

Render sits behind Cloudflare, and the app sees a local sidecar proxy as its socket peer:

```
socket peer:      127.0.0.1                         (Render's in-container proxy)
X-Forwarded-For:  <client>, <Cloudflare edge>, <Render internal 10.x>
```

Four requests showed the same 3-entry shape, with different Cloudflare edges and Render internal IPs each time.

- **With `TRUST_PROXY_HOPS = 1` the API would see a Render internal `10.x` address as the client.** Every Viewer would share a few rate-limit buckets, and the Viewer's country lookup (Probe choice, Viewer Location) would fail.
- **`TRUST_PROXY_HOPS = 3`** (the socket peer, Render internal, Cloudflare edge) yields the real client.
- **Spoofing:** a client-sent `X-Forwarded-For: 6.6.6.6` is kept but *prepended* (`6.6.6.6,<client>, <edge>, <render>`), so counting 3 hops from the right still yields the real client. A client-sent `True-Client-IP` or `X-Real-IP` was overwritten or stripped. A client-sent `CF-Connecting-IP` was rejected by Cloudflare (error 1000).
- `CF-Connecting-IP` / `True-Client-IP` are also trustworthy here, but they depend on Render continuing to front services with Cloudflare. Counting hops keeps to the standard header. Either way, a change in Render's proxy chain would break client-IP detection, so the API should log a warning if the resolved client IP is in a blocked range.
