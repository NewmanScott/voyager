# M0 spike: network feasibility on Render (throwaway)

Issue #3. Lives only on branch `spike/m0-render`. Results go in `docs/spikes/0001-render-network-feasibility.md`.

| File | Check |
|------|-------|
| `server.mjs` `/health` | 1: the Docker service deploys |
| `server.mjs` `/traceroute/all`, `/traceroute?target=` | 2: unprivileged `traceroute -U -n` / `tracepath` (fixed targets only) |
| `server.mjs` `/sse`, `sse.html` | 3: SSE through Render's proxy, heartbeat |
| `globalping-check.mjs` | 4: Globalping (run locally: `DEFAULT_PROBE_LOCATION='Virginia+US' node globalping-check.mjs`) |
| `server.mjs` `/memory` | 5: memory with GeoLite2 loaded |
| `server.mjs` `/headers` | 6: `X-Forwarded-For` format |

Run everything on Render with: `bash spikes/m0-render/wizard.sh`
