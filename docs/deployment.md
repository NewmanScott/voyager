# Deployment

Both services are defined in [`render.yaml`](../render.yaml) (a Render Blueprint) and deploy from `main`, in Virginia, on the free plan ([architecture.md §5](./spec/architecture.md#5-deployment-topology)).

| Service | Render type | Built from | Health check |
|---|---|---|---|
| `voyager-api` | Web service, Docker | `apps/api/Dockerfile`, context = repo root | `/api/v1/health` |
| `voyager-web` | Static site | `npm ci && npm run build -w apps/web`, publishes `apps/web/dist/web/browser` | — |

## Deploy only after CI passes

Each service has `autoDeployTrigger: checksPass` in `render.yaml`. Render's Blueprint spec describes `checksPass` as "Trigger a deploy only if the linked branch's CI checks pass"; it replaces the deprecated `autoDeploy` field. The checks are the GitHub Actions jobs in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), which run on every pull request and on every push to `main`.

`buildFilter` limits each service to the paths it is built from, so a docs-only change deploys nothing.

## One-time setup (manual)

These steps need a person with access to the Render and GitHub accounts.

1. **Merge to `main`.** Render deploys from `main`, so `render.yaml` and the workflow must be on `main` first.
2. **Create the Blueprint.** In the Render dashboard: **New > Blueprint**, connect the `NewmanScott/voyager` repository, branch `main`. Render reads `render.yaml` and lists `voyager-api` and `voyager-web`.
3. **Fill in the prompted values.** Render prompts for each `sync: false` variable only during this first creation. Service URLs are `https://<service name>.onrender.com` unless the name is taken, in which case Render adds a suffix: check the URL Render shows for each service and use the exact values.
   - `voyager-api` → `CORS_ALLOWED_ORIGINS` = the web origin, e.g. `https://voyager-web.onrender.com` (no trailing slash, no path).
   - `voyager-web` → `API_BASE_URL` = the API origin, e.g. `https://voyager-api.onrender.com`.
4. **Apply.** Render builds both services. If the URLs Render assigned differ from what you entered, correct the variables under each service's **Environment** tab and redeploy (for `voyager-web`, a new build is needed because `API_BASE_URL` is written into `config.json` at build time).
5. **Require CI in GitHub (recommended).** Under **Settings > Branches**, protect `main` and require the CI checks `Lint, type-check, test, build, audit` and `API Docker image builds and answers /health` before merging.
6. **Check it is live.**
   - `curl https://<api host>/api/v1/health` returns `{"status":"ok","version":"<git sha>"}`.
   - Open the web URL: the button reads "Waking measurement server…" while the API wakes (up to about a minute after 15 minutes idle), then "Trace route", with the API version shown below it.

## Environment variables

Nothing environment-specific is in the code: the API checks its environment with Zod at startup and exits with a list of bad variables, and the web build fails if `API_BASE_URL` is missing or invalid.

### `voyager-api` (runtime)

| Variable | Set by | Value | Notes |
|---|---|---|---|
| `NODE_ENV` | `render.yaml` | `production` | `development` \| `test` \| `production` |
| `PORT` | Render | `10000` | Default `3000` locally |
| `CORS_ALLOWED_ORIGINS` | You (prompted) | `https://voyager-web.onrender.com` | **Required.** Comma-separated exact origins |
| `TRUST_PROXY_HOPS` | `render.yaml` | `3` | Render sidecar, Render internal, Cloudflare edge ([spike 0001](./spikes/0001-render-network-feasibility.md)). Also the default |
| `LOG_LEVEL` | `render.yaml` | `info` | pino level |
| `RENDER_GIT_COMMIT` | Render | commit SHA | Reported as `version` by `/health` |
| `GIT_SHA` | optional | commit SHA | Overrides `RENDER_GIT_COMMIT`; falls back to `dev` |
| `TRACE_TIMEOUT_MS` | optional | `60000` | A running Trace is aborted after this long. The default is `60000` (60 s) |
| `HTTP_CHECK_TIMEOUT_MS` | optional | `10000` | The HTTP Check's own budget; past it, the Trace is `ready` with `HTTP_CHECK_FAILED` (security.md §7). The default is `10000` (10 s) |
| `TRACE_TTL_SECONDS` | optional | `600` | A finished Trace is kept this long, then answers `404`. The default is `600` (10 minutes) |
| `RENDER_EXTERNAL_HOSTNAME` | Render | `voyager-api-6zan.onrender.com` | The API's public hostname, refused as a Target (security.md §3.7) |
| `API_HOSTNAME` | optional | `api.example.com` | Overrides `RENDER_EXTERNAL_HOSTNAME`, e.g. for a custom domain. A bare hostname: no scheme, port or path |
| `TRACE_SOURCE` | `render.yaml` | `globalping` | The only value allowed in production: the API refuses to start with `fake` when `NODE_ENV=production` (ADR-0002). `fake` plays back a recorded Route with no network, for development and tests only |
| `GLOBALPING_TOKEN` | You (Render dashboard, `sync: false`) | *(secret)* | Optional. Sent as `Authorization: Bearer …`; never logged. Without it Globalping is called unauthenticated, with lower limits (250 measurements per hour per IP instead of 500). Empty means unset |
| `DEFAULT_PROBE_LOCATION` | `render.yaml` | `Virginia+US` | Globalping `magic` location used when the Viewer's country is unknown or has no Probe (`PROBE_LOCATION_FALLBACK`). Join terms with `+`: a comma matches no Probe (spike 0001). Also the default |
| `GLOBALPING_API_URL` | optional | `https://api.globalping.io/v1` | The default; override only to point at another Globalping deployment |

Later milestones add the GeoLite2 paths, rate limits and the `MAXMIND_LICENSE_KEY` build secret, as listed in [architecture.md §5](./spec/architecture.md#environment-variables). None is needed yet.

### `voyager-web` (build time)

| Variable | Set by | Value | Notes |
|---|---|---|---|
| `API_BASE_URL` | You (prompted) | `https://voyager-api.onrender.com` | **Required.** Written to `config.json`, which the app loads at startup |
| Node version | `.node-version` | `22` | Read by Render's native Node runtime |

### Secrets

- `GLOBALPING_TOKEN` (optional): create a token in the Globalping dashboard and set it on `voyager-api` under **Environment**. A Blueprint created before #19 does not prompt for it, so add it by hand.

The MaxMind license key and the Render deploy hook (for `refresh-geolite.yml`) arrive with later milestones and are kept only in Render and GitHub secrets ([security.md §8](./spec/security.md#8-information-exposure)).

## Local development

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
