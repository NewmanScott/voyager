# Spike 0002: placing router IPs at city level

Run on 2026-12-14. Desk research plus live lookups against RIPE IPmap, the CAIDA Hoiho API, PeeringDB and the LACeS anycast census (no Globalping calls). Bracketed numbers cite the Sources list.

Problem: GeoLite2 City + the plausibility check (`architecture.md` §3.4) places only ~2 of 9 Hops. Backbone routers come back country-only (Arelion AS1299 → `SE`) or with no location.

| # | Source | Verdict |
|---|--------|---------|
| 1 | RIPE IPmap (API + daily dump) | **Use first.** Placed 4 of 4 example router IPs at city level, using latency evidence |
| 2 | Hostname geohints (IATA tokens from the PTR) | **Use as fallback.** Cheap, local; Hoiho has no rule for `twelve99.net` |
| 3 | PeeringDB IX prefixes | **Optional, low yield**, and its AUP is restrictive |
| 4 | Anycast census (LACeS) | **Use for the Destination.** Both Cloudflare Destinations are listed |
| 5 | Paid DBs (IPinfo, MaxMind GeoIP2, IP2Location) | **Skip.** No published infrastructure-IP accuracy; city level from $26/month (IPinfo) to $6,980/year (IP2Location DB5) |

## Consequences

- Add **IPmap as the first placement source**. The best option is a local copy of its daily dump, if the RIPE NCC confirms it may be used that way (see Risks). Otherwise use its batched API with a cache.
- Add an **anycast check before placing the Destination**. An anycast Destination is shown as "anycast: many locations", not as a pin.
- Add a **local hostname-hint matcher** (IATA codes from OurAirports) for Hops IPmap does not know.
- Placement needs a `source` field, so the UI and the logs can say which source placed each Hop.

## 1. RIPE IPmap

**What it is.** The RIPE NCC's "API for mapping core Internet infrastructure" [1]. It has seven engines [2]:

- `latency`: speed-of-light radius from a week of RIPE Atlas traceroutes, with an `anycast` flag when the RTTs form more than one disjoint cluster.
- `single-radius`: queued, rate-limited RIPE Atlas measurements made on demand.
- `reverse-dns`: PTR naming schemes, learned with CAIDA's `sc_hoiho`.
- `crowdsourced`: contributed location sets.
- `ixp`: PeeringDB.
- `simple-anycast`.
- `worlds`: maps evidence to GeoNames cities.

Scores are relative ranks, not accuracy [2].

**Endpoints** [3], base `https://ipmap-api.ripe.net/v1/`, no auth. The docs ask callers to add a `?client=<name>` parameter [2].

- `GET /locate/{ip}/best`: one location. `GET /locate/{ip}`: all candidates.
- `GET /locate/all?resources=ip1,ip2,…`: batched.
- `GET /locate/{ip}/partials[/{engine}]`: per-engine results. `?engines=a,b` filters engines.

**Live results** (2026-12-14, `/best`):

| IP | PTR | IPmap | Evidence |
|---|---|---|---|
| 62.115.162.226 | lax-b6-link.ip.twelve99.net | Los Angeles | latency minRtt 0.256 ms, radius 10 km, 13 confirmations; rDNS `naive` |
| 62.115.112.246 | lax-bb2-link… | Los Angeles | latency 0.528 ms, radius 27 km |
| 62.115.140.157 | lax-b22-link… | Los Angeles | latency 0.549 ms, radius 33 km, 63 confirmations |
| 141.101.73.111 | none | Chicago | latency 0.27 ms, radius 24 km |
| 104.20.23.154 | none | **Delhi** (score 40, alternatives Rome, Prague, Las Vegas) | latency `numClusters: 5, anycast: true` |
| 172.66.147.243 | none | `location: null` | `single-radius` "queued" |

Response shape: `location {cityName, countryCodeAlpha2, latitude, longitude, iataCode, geonameId, score, contributions{latency{minRtt, radius{maxDistanceMetres}, confirmations}, reverse-dns{matchType}}}`, `alternatives[]`, and `metadata.service.contributions[ip].engines[]`, each with `empty` and `metadata` (`anycast`, `numClusters`, `ptr`). One call took about 0.37 s, and a batch of 6 took 0.56 s (≈10 KB).

**Lesson:** IPmap returns a city for anycast IPs too (Delhi above). Voyager must read the `anycast` flag and never use `/best` for the Destination on its own.

**Bulk.** IPmap publishes a daily dump at `ftp.ripe.net/ripe/ipmap/`, holding the "best" result per IP [2][4]. Since 2023-03-22 it covers IPs known to the latency, single-radius or crowdsourced engines [4]. Columns: `ip/32, locationId, city, state, country, cc2, cc3, lat, lon, score`. The 2026-12-14 file is 15 MB bz2 / 147 MB CSV. It has 1,184,686 rows (617,965 IPv4) and 4,628 distinct locations. **All four router IPs above are in it.** The two anycast Destinations are not (104.20.23.154 is, as Delhi).

**Rate limits.** None are published for the locate API. Only `single-radius` is described as queued and rate-limited [2].

**Terms.** The API falls under the RIPE NCC Website and Publicly Available Services ToS [2][5]:

- It has no attribution clause.
- Services are best-effort and may be withdrawn at any time (cl. 2.5, 4.3, 5.1).
- Cl. 3.5 forbids users to "re-package, download, compile, re-distribute or re-Use" the data. This is unclear for a public app that shows the data or keeps a copy of the dump, so the RIPE NCC should be asked in writing.

## 2. Hostname geohints

**Hoiho** (CAIDA) learns regexes that pull geohints out of router hostnames: IATA, UN/LOCODE, CLLI, place names and country codes [6][7]. On ground truth from 13 domain suffixes it was correct for **94.0%** of hostnames with a geohint, against 73.1% (HLOC) and 56.6% (DRoP). It was 78.6% correct on operators' custom codes [6][7]. In the authors' slides, Hoiho reaches 94.0% coverage at 95.6% PPV; undns covers only 21.8% but at 98.3% PPV [7].

Availability:

- The rulesets ship in CAIDA ITDK releases. Releases older than one year are public under the CAIDA AUA, which requires citation and reporting of publications [8][9].
- The code is in scamper [6].
- A public API exists at `api.hoiho.caida.org` (OpenAPI: "Please limit to 1 request/sec") [10][11].

Live test: the API (ruleset 2024-08) matched `ae6.mpr1.tor3.ca.zip.zayo.com` → Toronto, but **matched neither `lax-b6-link.ip.twelve99.net` nor `chi-bb2-link.ip.twelve99.net`**. IPmap's own reverse-dns engine tagged the LAX names only as `naive` [2], its lowest tier: tokens that map to known geohints, with no learned pattern.

So for Arelion, a plain local rule is enough: the first label's leading 3-letter token is an IATA code. It must stay subject to the plausibility check.

Code datasets:

- **OurAirports** `airports.csv`: public domain, rebuilt nightly, with `iata_code`, `latitude_deg` and `municipality` [12][13]. Metro codes such as `CHI` are not airports, so keep a small hand-made table; IPmap's `worlds` returns `iataCode: "CHI"` for Chicago.
- **UN/LOCODE**: published by UNECE [14]. Its reuse terms are unclear (a site licence for personal, non-commercial use against a CC BY 4.0 footer) [15], so do not bundle it without confirmation.
- **CLLI**: proprietary to iconectiv and licensed per code and query [16]. Not usable.

## 3. PeeringDB

Endpoints [17]:

- `/api/ixpfx`: IX peering-LAN prefixes. Checked live: `206.223.115.0/24` → `ixlan_id 3814`.
- `/api/netixlan?ipaddr4=`: an exact IP on an IX.
- From there, `ix` gives the city and `ixfac` / `fac` the facility.

None of the example IPs are IX addresses (`netixlan?ipaddr4=62.115.162.226` → `[]`). IX LANs appear in traces only at public peering points.

Limits: anonymous 20 req/min per IP, authenticated 40/min. The docs recommend a local `peeringdb-py` sync rather than live queries [18].

**AUP** [19]: "Except for Internet operational purposes … no part of the PeeringDB data may be reproduced, stored …". It is "not … any other commercial application", and the data "may not be passed on in bulk". A public visualiser probably needs PeeringDB's approval. IPmap's `ixp` engine already uses PeeringDB [2], so Voyager can get IX placements through IPmap instead.

## 4. Anycast Destinations

- Cloudflare says every data centre announces the same IP ranges and BGP picks the nearest [20]. It publishes its ranges [21] (e.g. `104.16.0.0/13`, `172.64.0.0/13`, `141.101.64.0/18`). Being in a CDN range does not make an IP anycast: 141.101.73.111 is a unicast router hop (IPmap: one latency cluster, Chicago).
- The **LACeS anycast census** (University of Twente) is a daily list of anycast /24 and /48 prefixes, with PoP locations it infers [22][23]. It is CC BY-NC-SA 4.0 [22]. The IPv4 file is 4.9 MB gz with 39,440 prefixes. **Both 104.20.23.0/24 and 172.66.147.0/24 are listed (AS13335).** 141.101.73.0/24 is not.
- **Honest display:** mark the Destination "anycast". Do not drop a pin from any database. If you want a hint, say "probably served from near the last placed Hop". The physical site is the PoP the Probe's route reached, and the last unicast Hops already bound it. Do not draw the census's PoP list as the Destination's location.

## 5. Paid databases

- **IPinfo:**
  - Lite is free, country + ASN only, CC BY-SA 4.0, attribution required [24][25].
  - City level starts at Core, $26/month for 150k requests [24].
- **MaxMind GeoIP2 City:**
  - Database price is not published [26].
  - Web service City Plus costs $0.0003/query [27].
  - MaxMind claims 99.8% at country level and about 66% for US cities within 50 km [28]. It makes no claim for router or backbone IPs.
- **IP2Location DB5:**
  - Site licence $6,980/year [29].
  - LITE is free with prominent attribution; standalone redistribution is barred [30].

None of the three publishes accuracy figures for infrastructure IPs, and all infer location passively. They are not worth paying for here.

## 6. Other: geofeeds

RFC 9632 lets operators publish self-reported `prefix,country,region,city` CSVs, linked from `inetnum` objects [31]. Geofeeds mostly cover customer and eyeball space, not backbone links. Low priority; IPmap's response already includes a `geofeed` string.

## Recommended pipeline

Each step's point still goes through the plausibility check, and an implausible result falls through to the next step.

1. **Anycast check** (the Destination and every Hop): the IP's /24 is in the LACeS census, or IPmap reports `latency.metadata.anycast === true` → `{placed: false, reason: 'anycast'}`.
2. **IPmap**: local dump lookup if permitted. Otherwise one batched `/locate/all` call per Trace, with a 2 s timeout and a 7-day cache. Use `latency.radius.maxDistanceMetres` as the accuracy radius when present.
3. **Hostname hint**: Globalping's `resolvedHostname` → leading IATA token → OurAirports point, with a 50 km radius.
4. **GeoLite2 City**: today's step.
5. **Country-only**: no point, as today.

PeeringDB comes only through IPmap's `ixp` engine, unless approval is obtained.

**Expected gain on the examples:**

- The three `lax-*` Hops and 141.101.73.111 go from country-only/none to placed (Los Angeles, Chicago), if they pass the plausibility check. From Buffalo, Los Angeles needs rttMin ≳ 35 ms and Chicago ≳ 7 ms.
- `chi-bb2-link` is placed via the hostname hint (CHI).
- Both Cloudflare Destinations become explicitly "anycast" rather than unplaced or wrong.
- `cloudflareusinc-ic-…` (a PNI) has no geohint. It depends on IPmap coverage, unverified because its IP was not to hand.
- Roughly 2/9 → 6–7/9 placed, with the Destination labelled.

**Obligations:**

- RIPE NCC ToS: written confirmation for a dump copy or for showing the data publicly; credit "RIPE IPmap" anyway.
- LACeS: CC BY-NC-SA. Attribute, keep Voyager non-commercial, and share any republished derived list alike.
- OurAirports: none (public domain).
- GeoLite2: unchanged.

**Operational cost:**

- Dump route: a daily 15 MB download at build time or in a refresh job. Loaded as a sorted `Uint32Array` of IPv4 keys plus a `Uint16` location index and a 4,628-entry table, it takes about 5–10 MB of memory (estimate; the raw CSV is 147 MB, so never load it as a `Map`).
- Census: about 40k prefixes, under 2 MB.
- OurAirports IATA subset: about 10k rows, under 1 MB.
- Lookups stay local and sub-millisecond, with no extra latency per Trace.
- API route: one call of about 0.4–0.6 s per Trace on a cache miss, run in parallel with the existing GeoLite2 lookups.

**Open risks:**

- RIPE ToS cl. 3.5 and possible withdrawal of the service (cl. 4.3).
- IPmap's `naive` rDNS and `crowdsourced` results can be stale or wrong. Prefer results with a `latency` contribution.
- A dump baked into the image goes stale between deploys.
- Census coverage is per /24 and daily, so newly anycast prefixes can be missed.
- IATA tokens can collide with other words (e.g. `bb2`, `ic`). Match only the leading token, and only for whitelisted domain suffixes.
- Plausibility bounds are wide for distant Hops: at 60 ms the radius is 6,000 km. So the check catches the Denmark-at-12-ms kind of error, but not a wrong city on the same continent. Ranking sources by evidence (latency first) matters more than the check.

## Sources

1. RIPE IPmap docs home — https://ipmap.ripe.net/docs/
2. RIPE IPmap manual (engines, using the API, full dumps) — https://ipmap.ripe.net/docs/01.manual/
3. RIPE IPmap API reference — https://ipmap.ripe.net/docs/02.api-reference/
4. IPmap dump directory and README — https://ftp.ripe.net/ripe/ipmap/ , https://ftp.ripe.net/ripe/ipmap/README.txt
5. RIPE NCC Terms of Service — https://www.ripe.net/about-us/legal/terms-of-service
6. Luckie et al., "Learning to Extract Geographic Information from Internet Router Hostnames", CoNEXT 2021 — https://par.nsf.gov/biblio/10322969 ; https://researchcommons.waikato.ac.nz/handle/10289/15254
7. Authors' CoNEXT 2021 slides — https://users.caida.org/~mjl/conext-geo.pdf
8. CAIDA ITDK — https://www.caida.org/data/internet-topology-data-kit ; https://www.caida.org/catalog/datasets/internet-topology-data-kit/includes/about-202503/
9. CAIDA AUA for public datasets — https://caida.org/about/legal/aua/public_aua
10. CAIDA blog, Hoiho API — https://www.caida.org/blog/hoiho-api-holistic-orthography-of-internet-hostname-observations/
11. Hoiho API OpenAPI spec — https://api.hoiho.caida.org/openapi.json
12. OurAirports data and licence — https://ourairports.com/data/
13. OurAirports data dictionary — https://ourairports.com/help/data-dictionary.html
14. UNECE UN/LOCODE — https://unece.org/trade/cefact/unlocode-code-list-country-and-territory
15. UN/LOCODE terms discussion and download script — https://github.com/ga-group/un-locode
16. iconectiv CLLI licensing FAQ — https://www.commonlanguage.com/support/faq/location-identification
17. PeeringDB API docs — https://www.peeringdb.com/apidocs/
18. PeeringDB query limits — https://docs.peeringdb.com/howto/work_within_peeringdbs_query_limits/
19. PeeringDB AUP — https://www.peeringdb.com/aup
20. Cloudflare, "Cloudflare servers don't own IPs anymore" — https://blog.cloudflare.com/cloudflare-servers-dont-own-ips-anymore/ ; https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/
21. Cloudflare IP ranges — https://www.cloudflare.com/ips/ , https://www.cloudflare.com/ips-v4/
22. LACeS anycast census repo (README, licence) — https://github.com/ut-dacs/anycast-census
23. Hendriks et al., "LACeS: an Open, Fast, Responsible and Efficient Longitudinal Anycast Census System" — https://doi.org/10.1145/3730567.3764484 ; https://arxiv.org/abs/2503.20554
24. IPinfo pricing — https://ipinfo.io/pricing
25. IPinfo Lite — https://ipinfo.io/lite
26. MaxMind GeoIP databases — https://www.maxmind.com/en/geoip-databases
27. MaxMind GeoIP web services pricing — https://www.maxmind.com/en/geoip-api-web-services
28. MaxMind geolocation accuracy — https://support.maxmind.com/hc/en-us/articles/4407630607131 ; https://www.maxmind.com/en/geoip-accuracy-comparison
29. IP2Location DB5 — https://www.ip2location.com/database/db5-ip-country-region-city-latitude-longitude
30. IP2Location LITE terms — https://lite.ip2location.com/terms-of-use
31. RFC 9632, Finding and Using Geofeed Data — https://www.rfc-editor.org/rfc/rfc9632
