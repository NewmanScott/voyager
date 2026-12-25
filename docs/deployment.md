# Deployment

This page takes you from a fork of this repository to your own running copy of Voyager on Render's free plan. Follow the steps in order: each one needs the one before it.

Both services are defined in [`render.yaml`](../render.yaml), a Render Blueprint. They deploy from `main` on the free plan, the API in Virginia ([architecture.md §5](./spec/architecture.md#5-deployment-topology)).

| Service | Render type | Built from | Health check |
|---|---|---|---|
| `voyager-api` | Web service, Docker | `apps/api/Dockerfile`, context = repo root | `/api/v1/health` |
| `voyager-web` | Static site | `npm ci && npm run build -w apps/web`, publishes `apps/web/dist/web/browser` | — |

## What you need first

| Account | Cost | What you get from it | Needed? |
|---|---|---|---|
| GitHub | Free | Your fork, with GitHub Actions for CI and the weekly GeoLite2 refresh | Yes |
| [Render](https://render.com) | Free plan | Both services | Yes |
| [MaxMind GeoLite2](https://www.maxmind.com/en/geolite2/signup) | Free | An **Account ID** and a **license key**: the API image downloads GeoLite2 City and ASN while it builds ([ADR-0005](./adr/0005-local-geolite2-refreshed-by-scheduled-redeploy.md)) | Yes: without it every API build fails |
| [Globalping](https://dash.globalping.io) | Free | An API token, `GLOBALPING_TOKEN` | No: without it Globalping allows 250 measurements an hour from the API's IP instead of 500 |

For MaxMind: sign up for GeoLite2, then under **Manage License Keys** create a license key. Note the Account ID and the key: the key is shown only once.

## Steps

### 1. Fork and turn on Actions

Fork the repository on GitHub. A fork starts with GitHub Actions switched off. Open the fork's **Actions** tab and enable workflows. Scheduled workflows stay off in a fork even then, so also open **Actions > Refresh GeoLite2** and select **Enable workflow**.

Without Actions no CI checks run, and Render deploys only when they pass (see [How deploys are gated](#how-deploys-are-gated)).

### 2. Create the Blueprint

In the Render dashboard, select **New > Blueprint**, connect your fork and choose branch `main`. Render reads `render.yaml` and lists `voyager-api` and `voyager-web`.

Render prompts for each `sync: false` variable, and only during this first creation:

- `voyager-api` → `GLOBALPING_TOKEN`: your token, or leave it empty.
- `voyager-api` → `CORS_ALLOWED_ORIGINS` and `voyager-web` → `API_BASE_URL`: you don't know the URLs yet. Render names a service `https://<service name>.onrender.com` and adds a suffix when the name is taken, as `voyager-api` and `voyager-web` already are. Enter `https://example.com` in both for now: step 4 replaces them.

Select **Apply**. Render starts building both services. **The first `voyager-api` build fails**, because the MaxMind secret file it needs can only be added to a service that already exists. That is expected: step 3 adds it.

### 3. Add the `GeoIP.conf` secret file

Render dashboard > `voyager-api` > **Environment** > **Secret Files** > **Add Secret File**. Name the file exactly `GeoIP.conf`, with these contents:

```
AccountID <your account ID>
LicenseKey <your license key>
EditionIDs GeoLite2-City GeoLite2-ASN
```

Save. Render mounts it only into the Docker build step that runs `geoipupdate`, as the build secret `GeoIP_conf` (Render replaces the `.` with `_`). Keep it a secret file, never an environment variable: Render passes environment variables to `docker build` as build arguments, which can end up in the image. Never commit a `GeoIP.conf`; `.dockerignore` keeps one out of the build context anyway.

### 4. Set the real URLs

Each service's dashboard page shows its URL, for example `https://voyager-web-xxxx.onrender.com`. Under each service's **Environment** tab, set:

- `voyager-api` → `CORS_ALLOWED_ORIGINS` = the web URL, with no trailing slash and no path.
- `voyager-web` → `API_BASE_URL` = the API URL, with no trailing slash.

### 5. Deploy both services

On each service select **Manual Deploy > Deploy latest commit**. `voyager-web` needs a new build, not a restart: `API_BASE_URL` is written into `config.json` at build time.

The `voyager-api` build log should show `geoipupdate` fetching both editions. The API refuses to start without them.

### 6. Store the deploy hook in GitHub

GeoLite2 is updated twice a week and is baked into the image, so a weekly redeploy keeps it fresh. Render dashboard > `voyager-api` > **Settings** > **Deploy Hook**: copy the URL. Anyone with it can deploy, so treat it as a secret.

In your fork, go to **Settings > Secrets and variables > Actions > New repository secret**, name it `RENDER_DEPLOY_HOOK_URL` and paste the URL as its value. With the GitHub CLI: `gh secret set RENDER_DEPLOY_HOOK_URL`, then paste it when asked.

Then run **Actions > Refresh GeoLite2 > Run workflow** once. It should pass and start a new `voyager-api` deploy. After that it runs every Wednesday at 06:00 UTC. Without the secret it fails with a message naming the secret.

### 7. Check it is live

- `curl https://<api host>/api/v1/health` returns `{"status":"ok","version":"<git sha>"}`.
- `https://<api host>/api/docs` returns the OpenAPI 3.1 document.
- Open the web URL. The button reads "Waking measurement server…" while the API wakes up, which takes up to about a minute after 15 minutes idle. Then it reads "Trace route", with the API version below it. Start a Trace to any public website.
- Or, from a clone: `npm run smoke:live -- <sha on main> --api https://<api host>`. It waits until `/health` reports that commit, then runs one real Trace and exits 0 when it reaches `ready`.

## How deploys are gated

Each service has `autoDeployTrigger: checksPass` in `render.yaml`. Render's Blueprint spec describes `checksPass` as "Trigger a deploy only if the linked branch's CI checks pass"; it replaces the deprecated `autoDeploy` field. The checks are the GitHub Actions jobs in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), which run on every pull request and on every push to `main`:

| Job | What it proves |
|---|---|
| `Lint, type-check, test, build, audit` | `npm run lint`, `typecheck`, `test`, `build` and `npm audit --omit=dev --audit-level=high` pass |
| `End-to-end (Playwright, fake Trace Source)` | The web app traces a recorded Route end to end, and passes axe accessibility checks |
| `API Docker image builds and answers /health` | The image builds with MaxMind's test databases, refuses to build without the `GeoIP.conf` secret, and answers `/health` |

A push to `main` therefore deploys only once all three pass. `buildFilter` limits each service to the paths it is built from, so a docs-only change deploys nothing.

If your GitHub plan offers branch protection for your repository, protect `main` under **Settings > Branches** and require the three checks before merging, so a failing change cannot reach `main` at all.

## Region

The API runs in Render's Virginia region, set by `region: virginia` on `voyager-api` in `render.yaml`. Render can't move a service once it exists, so to use another region, change `render.yaml` before step 2. The web app is a static site served from Render's CDN, so it has no region.

The region doesn't change what a Trace measures: a Globalping Probe near the Viewer measures it, not Render ([ADR-0003](./adr/0003-origin-is-a-probe-near-the-viewer.md)). It changes two things:

- How far the browser's requests travel to the API.
- `TRUST_PROXY_HOPS=3`, the proxies in front of the API, which [spike 0001](./spikes/0001-render-network-feasibility.md) counted in Virginia. In another region, start a Trace from two different networks and check that the `viewer` field of the two `Trace started` log lines differs. If it doesn't, every Viewer shares one per-IP limit.

`DEFAULT_PROBE_LOCATION` (`Virginia+US`) is a separate setting: it chooses the Probe used when the Viewer's country is unknown, wherever the API runs.

## Environment variables

Nothing environment-specific is in the code: the API checks its environment with Zod at startup and exits with a list of bad variables, and the web build fails if `API_BASE_URL` is missing or invalid.

### `voyager-api` (runtime)

| Variable | Set by | Value | Notes |
|---|---|---|---|
| `NODE_ENV` | `render.yaml` | `production` | `development` \| `test` \| `production` |
| `PORT` | Render | `10000` | Default `3000` locally |
| `CORS_ALLOWED_ORIGINS` | You (prompted) | `https://voyager-web-xxxx.onrender.com` | **Required.** Comma-separated exact origins |
| `TRUST_PROXY_HOPS` | `render.yaml` | `3` | Render sidecar, Render internal, Cloudflare edge ([spike 0001](./spikes/0001-render-network-feasibility.md)). Also the default |
| `LOG_LEVEL` | `render.yaml` | `info` | pino level |
| `RENDER_GIT_COMMIT` | Render | commit SHA | Reported as `version` by `/health` |
| `GIT_SHA` | optional | commit SHA | Overrides `RENDER_GIT_COMMIT`; falls back to `dev` |
| `TRACE_TIMEOUT_MS` | optional | `60000` | A running Trace is aborted after this long. The default is `60000` (60 s) |
| `HTTP_CHECK_TIMEOUT_MS` | optional | `10000` | The HTTP Check's own budget; past it, the Trace is `ready` with `HTTP_CHECK_FAILED` (security.md §7). The default is `10000` (10 s) |
| `DELEGATION_PATH_TIMEOUT_MS` | optional | `20000` | The Delegation Path's own time limit, from `tracing`; past it, the Trace is `ready` without one (logged as `time-limit`). The default is `20000` (20 s) |
| `TRACE_TTL_SECONDS` | optional | `600` | A finished Trace is kept this long, then answers `404`. The default is `600` (10 minutes) |
| `RENDER_EXTERNAL_HOSTNAME` | Render | `voyager-api-xxxx.onrender.com` | The API's public hostname, refused as a Target (security.md §3.7) |
| `API_HOSTNAME` | optional | `api.example.com` | Overrides `RENDER_EXTERNAL_HOSTNAME`, e.g. for a custom domain. A bare hostname: no scheme, port or path |
| `TRACE_SOURCE` | `render.yaml` | `globalping` | The only value allowed in production: the API refuses to start with `fake` when `NODE_ENV=production` (ADR-0002). `fake` plays back a recorded Route with no network, for development and tests only |
| `GLOBALPING_TOKEN` | You (prompted, `sync: false`) | *(secret)* | Optional. Sent as `Authorization: Bearer …`; never logged. Without it Globalping is called unauthenticated, with lower limits (250 measurements per hour per IP instead of 500). Empty means unset |
| `DEFAULT_PROBE_LOCATION` | `render.yaml` | `Virginia+US` | Globalping `magic` location used when the Viewer's country is unknown or has no Probe (`PROBE_LOCATION_FALLBACK`). Join terms with `+`: a comma matches no Probe (spike 0001). Also the default |
| `GLOBALPING_API_URL` | optional | `https://api.globalping.io/v1` | The default; override only to point at another Globalping deployment |
| `GEOLITE2_CITY_PATH` / `GEOLITE2_ASN_PATH` | optional | `/data/GeoLite2-City.mmdb` / `/data/GeoLite2-ASN.mmdb` | Where the image puts GeoLite2; these are the defaults. In production the API refuses to start if either file is missing |
| `IPMAP_ENABLED` | `render.yaml` | `true` | RIPE IPmap places Hops before GeoLite2 (ADR-0006). Set `false` in the Render dashboard to switch it off with no code deployed, e.g. if IPmap is down and every Trace shows `IPMAP_UNAVAILABLE`. Also the default |
| `LIMIT_TRACES_RUNNING_PER_IP` | optional | `1` | Running Traces one IP may have at once; past it, `429 CONCURRENT_TRACE` (security.md §7). Also the default |
| `LIMIT_TRACES_PER_IP_PER_MINUTE` / `LIMIT_TRACES_PER_IP_PER_HOUR` | optional | `3` / `20` | Traces one IP may start in any minute / hour; past it, `429 RATE_LIMITED`. Also the defaults |
| `LIMIT_TRACES_PER_HOUR` | optional | `200` | Traces everyone together may start in any hour; past it, `429 CAPACITY_EXCEEDED`. Two Globalping tests a Trace keep this inside the 500-an-hour quota. Also the default |
| `LIMIT_STREAMS_PER_IP` | optional | `3` | Open event streams one IP may hold; past it, `429 RATE_LIMITED`. Also the default |
| `BODY_LIMIT_BYTES` | optional | `4096` | Larger request bodies get `413`. Also the default |
| `TRACE_STORE_CAPACITY` | optional | `500` | Traces held in memory. When full, the oldest finished one is evicted; with none finished, `429 CAPACITY_EXCEEDED`. Also the default |

### `voyager-web` (build time)

| Variable | Set by | Value | Notes |
|---|---|---|---|
| `API_BASE_URL` | You (prompted) | `https://voyager-api-xxxx.onrender.com` | **Required.** Written to `config.json`, which the app loads at startup |
| Node version | `.node-version` | `22` | Read by Render's native Node runtime |

### Secrets

| Secret | Where it lives | Needed for |
|---|---|---|
| `GeoIP.conf` | Render: `voyager-api` > Environment > Secret Files (step 3) | Every `voyager-api` build |
| `GLOBALPING_TOKEN` | Render: `voyager-api` > Environment (step 2) | Optional: higher Globalping limits |
| `RENDER_DEPLOY_HOOK_URL` | GitHub: Actions repository secret (step 6) | The weekly GeoLite2 refresh |

They are kept only in Render and GitHub secrets ([security.md §8](./spec/security.md#8-information-exposure)). CI never downloads GeoLite2 and needs no secret: its image build uses `--build-arg GEOLITE2_SOURCE=test`, MaxMind's public test databases (`apps/api/test-data/geolite2/`).

## Local development

Locally the API reads MaxMind's test databases (`GEOLITE2_*_PATH` in `.env.example`), whose locations are made up, so most real Hops show "no location". To see real ones, download GeoLite2 with your own account (`geoipupdate -f GeoIP.conf -d <dir>`, outside the repository) and point both paths at it.

```sh
cp .env.example .env   # one file for both apps
npm install
npm run dev            # contracts (watch), API on :3000, web on :4200
```

### Globalping smoke test (by hand, never in CI)

```sh
npm run smoke:globalping -- 1.1.1.1                    # one real mtr from DEFAULT_PROBE_LOCATION
npm run smoke:globalping -- 1.1.1.1 --country DE       # from a Probe in the Viewer's country
npm run smoke:globalping -- 1.1.1.1 --record reachable # also rewrite fixtures/globalping/reachable.json
```

It runs `GlobalpingTraceSource` against the live API, using `GLOBALPING_TOKEN` from the environment or `.env` if set, and prints the Origin, Warnings and Route. `--record` writes the request and response bodies (and ETags, never headers or the token) to `packages/contracts/fixtures/globalping/` for the contract tests.
