# Spike 0001: network feasibility on Render (M0)

Issue: #3. Spike code: branch `spike/m0-render`, folder `spikes/m0-render/` (throwaway, not merged to main).

**Status:** in progress. Check 4 done; checks 1, 2, 3, 5, 6 waiting for the Render deploy.

| # | Check | Result |
|---|-------|--------|
| 1 | Docker web service deploys on the free plan (Virginia) | _pending_ |
| 2 | `tracepath` / `traceroute -U -n` returns ≥ 5 Responding Hops to 3 public targets | _pending_ |
| 3 | SSE unbuffered through Render's proxy; 15 s heartbeat keeps it open ≥ 60 s | _pending_ |
| 4 | Globalping: `mtr` on IP literal, `http` with `request.host`, Probe reuse, redirects (OQ-1) | **Pass**, with one config fix (below) |
| 5 | GeoLite2 City + ASN loaded, process under ~300 MB | _pending_ |
| 6 | `X-Forwarded-For` format behind Render's proxy | _pending_ |

## Check 4: Globalping (run 2026-12-13, unauthenticated, from `globalping-check.mjs`)

- **`mtr` accepts an IP-literal target.** `example.com` → `172.66.147.243`; Probe in Ashburn, VA (Oracle, AS31898). 6 hops, all responding, all with an ASN (`hops[].asn` is an array, e.g. `[13335]`). Hop fields: `resolvedAddress`, `resolvedHostname`, `asn[]`, `stats {min,max,avg,loss,…}`, `timings[{rtt}]`.
- **`http` accepts an IP target with `request.host`.** HTTPS `HEAD /` with `host: example.com` → `200`; TLS subject `CN=example.com`, so SNI follows `request.host`. Timings: `total, dns (null for IP targets), tcp, tls, firstByte, download`.
- **Probe reuse through `locations: "<mtr measurement id>"` works.** The `http` measurement ran on the identical Probe (same city, ASN, network).
- **Redirects are not followed (OQ-1 confirmed).** Plain HTTP to `github.com` → `301`, `headers.location = https://github.com/`. The MVP shows the status and `Location`, as `api.md` already assumes.

### Finding: the `DEFAULT_PROBE_LOCATION` default is wrong

`architecture.md` gives `DEFAULT_PROBE_LOCATION = "Virginia, US"`. Globalping's `magic` field does **not** treat a comma as "and": that string returns `422 no_probes_found`. Terms are combined with `+`. Each of these matched a Probe: `Virginia+US`, `Virginia`, `Ashburn`, `US-VA`, `US`.

**Action:** change the default to `Virginia+US` in `architecture.md`. Country codes (used for the Viewer's country, ADR-0003) work as single terms, e.g. `DE`.

## Checks 1, 2, 3, 5, 6

_Run `spikes/m0-render/wizard.sh` on the `spike/m0-render` branch, then record results here._

## Consequences

_To fill in once all checks are in: whether `LocalTraceSource` (#14) stays or is closed `wontfix`; any changes to ADR-0002, ADR-0003, `api.md`, `security.md`._
