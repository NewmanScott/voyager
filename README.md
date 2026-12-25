# Voyager

**See the network route to a website, replayed on a globe.**

Type a website's address. Voyager measures the route your request would take to it, one router ("Hop") at a time, from a measurement Probe in your country. It places each Hop on an interactive 3D globe and explains what you are looking at with the Trace's own numbers.

**Try it:** [voyager-web-4pqe.onrender.com](https://voyager-web-4pqe.onrender.com) · **API docs:** [OpenAPI 3.1 document](https://voyager-api-6zan.onrender.com/api/docs) · **Deploy your own:** [docs/deployment.md](docs/deployment.md)

![A Trace from a Globalping Probe to a Cloudflare address: the Route crosses the United States from Los Angeles to Buffalo and Chicago, and a Warning says the Probe's stated location doesn't match its Route.](docs/images/trace.png)

After a quiet spell, the first visit takes up to a minute while the free server wakes up (see [Known limitations](#known-limitations)).

## Why

Most people never see how their request travels across the internet, and most traceroute tools show a table of addresses. Voyager makes the route visible and explains it without ever making data up. A Hop is drawn only where it was actually located, and anything missing is shown as missing, with the reason.

### What's inside

- **Networking:** DNS resolution and its delegation path, traceroute via `mtr`, ASNs and anycast. It also checks each location against latency, which catches impossible ones: light in fibre only travels so far in 10 ms.
- **Backend:** a Fastify API that streams each Trace's progress over Server-Sent Events. It has typed contracts, abuse limits, SSRF defences, and an OpenAPI document generated from the same Zod schemas.
- **Frontend:** Angular 22 (standalone, signals, zoneless), a WebGL globe, a 2D fallback, a mobile bottom sheet and accessibility checks in CI.
- **Third-party integration:** the Globalping measurement network, RIPE IPmap and MaxMind GeoLite2, each with its terms respected and credited.
- **Delivery:** a monorepo with test-first development, CI that gates every deploy, and Render's free tier.

| The Hops tab | The Walkthrough |
|---|---|
| ![The Hops tab lists all 10 Hops with their round-trip times; each bar is the time so far, with what that Hop adds in blue.](docs/images/hops.png) | ![The Walkthrough's first Lesson explains what the URL asks for: the scheme, the IP address and the path.](docs/images/walkthrough.png) |

## How it works

```mermaid
flowchart LR
  Viewer([Viewer's browser])
  subgraph Render["Render (free plan)"]
    Web["voyager-web<br/>Angular 22 static site"]
    API["voyager-api, Virginia<br/>Node 22 + Fastify<br/>GeoLite2 baked into the image"]
  end
  Globalping["Globalping API"]
  Probe["Probe in the<br/>Viewer's country"]
  Site([Destination website])
  IPmap["RIPE IPmap"]

  Viewer -- HTTPS --> Web
  Viewer -- "HTTPS + SSE" --> API
  API -- "measurement request<br/>(token)" --> Globalping
  Globalping --> Probe
  Probe -- "mtr + HTTP check" --> Site
  API -- "Hop IPs only" --> IPmap
```

1. The browser sends `POST /api/v1/traces` with a URL. The API checks it: only public sites, no private or reserved addresses, and only the default ports (80 and 443).
2. The API resolves the hostname itself. It then asks Globalping to run `mtr` and an HTTP check against that exact IP, from a Probe in the Viewer's country. The API itself never connects to the website.
3. The browser follows the Trace over SSE through `resolving → tracing → enriching → ready`. Hops arrive one by one.
4. Each Hop is placed from RIPE IPmap, a city code in its hostname, or GeoLite2, tried in that order. A location is used only if the Hop's round-trip time makes it physically possible.
5. The globe replays the measured Route, and the Walkthrough explains it in Lessons.

`packages/contracts` holds the Zod schemas both apps share. The [architecture](docs/spec/architecture.md) has the full picture, and the [decision records](docs/adr/) say why it is built this way.

## API

The API is documented as an [OpenAPI 3.1 document](https://voyager-api-6zan.onrender.com/api/docs), served at `GET /api/docs` and generated from the schemas in `packages/contracts`. A test fails if a route is added without being documented. [docs/spec/api.md](docs/spec/api.md) describes the behaviour behind it: the error codes, the event stream and the limits.

```sh
curl -i -X POST https://voyager-api-6zan.onrender.com/api/v1/traces \
  -H 'content-type: application/json' -d '{"url":"https://example.com"}'
# 202, with the Trace's id and its events URL
```

## Known limitations

- **The Route starts at a Probe, not at your device.** A Globalping Probe in your country measures the Route, so it is the route from there, not from your home network. Voyager says so on every Trace. If your country has no Probe, Voyager measures from Virginia, US and says that instead.
- **Locations are approximate.** Hop locations come from IP geolocation and routing data, which are often wrong for backbone routers. Voyager draws a Hop only when its location is city-level and fits its round-trip time. Other Hops stay in the list with the reason, or their country is shaded. A Probe's own stated location can be wrong too, and Voyager notices when the Route contradicts it (as in the screenshot above).
- **Anycast destinations have no single location.** Cloudflare's 1.1.1.1 and many CDN addresses are announced from many places at once, and you reach the nearest one. Voyager shows such a Destination as "served from many locations" and doesn't draw it.
- **Cold starts.** On Render's free plan the API sleeps after 15 minutes without traffic, and the first request then takes up to about a minute. Until it is ready, the page says "Waking measurement server…".
- **Silent and internal Hops.** Some routers don't answer traceroute, and some use private addresses. They appear as "No response" or "Internal hop" and are never placed or guessed.
- **IPv4 only.** AAAA records are shown, but only the IPv4 address is traced.
- **Traces are short-lived and public.** Traces live in memory for 10 minutes, at most 500 at once (the oldest finished one goes first), and are lost when the server restarts. Globalping measurement results are public, so don't trace an address you want to keep private.
- **Shared free quotas.** Each IP can start 3 Traces a minute and 20 an hour, and all Viewers together 200 an hour, to stay inside Globalping's free quota.

## Develop

```sh
cp .env.example .env
npm install
npm run dev        # API on http://localhost:3000, web on http://localhost:4200
```

Locally the API plays back recorded Routes (`TRACE_SOURCE=fake`), so it needs no account. `npm run check` runs every CI gate: lint, type-check, tests, build and audit. `npm run e2e` runs the Playwright suite.

| Read | For |
|---|---|
| [GLOSSARY.md](GLOSSARY.md) | The domain terms: Trace, Hop, Origin, Probe, Placed Hop… |
| [docs/spec/](docs/spec/) | Requirements, architecture, API, security, testing |
| [docs/adr/](docs/adr/) | Why the major decisions were made |
| [docs/deployment.md](docs/deployment.md) | Deploying your own copy on Render |
| [CODING_STANDARDS.md](CODING_STANDARDS.md) | What review checks |

## License

The code is [MIT](LICENSE). The data Voyager uses keeps its own terms. GeoLite2 data is created by [MaxMind](https://www.maxmind.com) under the [GeoLite2 EULA](https://www.maxmind.com/en/geolite2/eula), and a deployment downloads it with its own free account rather than shipping it in this repository. Globalping and RIPE IPmap results are used under their providers' terms.
