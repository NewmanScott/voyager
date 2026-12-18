# Coding standards

The rules code in this repo must follow. `/code-review` checks every diff against this file, so each rule is meant to be checkable in a diff. Each one links to the spec or ADR it comes from: when the two disagree, the spec wins and this file gets fixed.

**Already enforced by tooling, so reviewers skip it:** formatting, lint rules, strict TypeScript (`strict`, `noUncheckedIndexedAccess`), test pass/fail, the coverage threshold, `npm audit`. If a rule here can be made a lint rule, do that and delete it from this file.

Severity: **MUST** rules are hard violations. **SHOULD** rules are judgement calls: break one only with a reason, written in a code comment or the PR.

---

## 1. Domain language

- **MUST** use the [GLOSSARY](./GLOSSARY.md) terms in names, types, log fields, error messages and UI text: `Trace`, `Route`, `Hop` (Responding / Silent / Internal), `Probe`, `Origin`, `Destination`, `Target`, `Viewer`, `Phase`, `Warning`. Don't use the glossary's _Avoid_ words (`node`, `router`, `step`, `dead hop`…).
- **MUST NOT** use one name for two concepts. A Target (what the Viewer typed) is not a Destination (the IP that was traced). The Origin is a Probe, never "the user" or "the server" (ADR-0003).
- **SHOULD** add a term to the glossary in the same PR that introduces it.

## 2. Module boundaries (`apps/api`)

- Dependency directions between `apps/api` modules ([architecture.md §3.1](./docs/spec/architecture.md)) are enforced by ESLint (`API_MODULES` in `eslint.config.js`), so reviewers skip them. Changing §3.1 means changing that table in the same PR.
- **MUST** keep pure modules pure: `ip-policy`, `target`, the parsers, the plausibility and placement logic, and (web) the replay engine and globe mappers do no I/O, read no clock and read no environment. Pass time and config in as arguments.
- **MUST** talk to Globalping only through the `TraceSource` interface. Nothing outside `trace-sources/` knows Globalping's request or response shapes.
- **MUST NOT** fall back from one Trace Source to another, ever (ADR-0002). If the configured source fails, the Trace fails with a code.
- **SHOULD** expose a small interface from each module (one or a few functions or a class) and keep helpers unexported.

## 3. Contracts and validation

- **MUST** define every request, response, SSE event, error code and warning code once, as a Zod schema in `packages/contracts`, and infer the TS type from it (`z.infer`). Don't hand-write a type that duplicates a schema.
- **MUST** validate at every trust boundary: incoming HTTP (Fastify Zod type provider), environment variables (`config/`, fail fast at startup), Globalping responses (parse before use), and SSE events in the browser.
- **MUST NOT** use `any`, `as` casts on external data, or non-null `!` to silence the type checker on data from outside the process. Parse it instead.
- **MUST** keep fixtures in `packages/contracts/fixtures/` valid against the schemas: there is a test for this, so update both together.

## 4. Security (from [security.md](./docs/spec/security.md))

- **MUST** pass only an IP that has passed `ip-policy.classify()` to anything that touches the network. Never pass a hostname onward: it might resolve differently next time.
  - The one exception: the `HOST_OVERRIDE_UNSUPPORTED` fallback, where the HTTP Check hands Globalping the hostname to resolve ([security.md §4](./docs/spec/security.md)).
- **MUST** fail closed: an IP or URL that can't be classified is blocked.
- **MUST** redact Internal Hops (blocked-range addresses) on the server *before* any event is emitted or any snapshot is stored.
- **MUST** derive the client IP only through Fastify's `trustProxy` set from `TRUST_PROXY_HOPS` (3 on Render, spike 0001). Never read `X-Forwarded-For`, `True-Client-IP` or `CF-Connecting-IP` directly.
- **MUST NOT** run anything through a shell. Use `execFile` with a fixed argument list.
- **MUST NOT** commit secrets or put them in an image layer. Secrets come from environment variables or Docker build secrets; document new ones in `.env.example` (with an empty value) and `docs/deployment.md`.
- **MUST NOT** put environment-specific URLs in code. The web app reads `config.json`; the API reads `config/`.

## 5. Errors

- **MUST** report API errors as problem+json with a `code` from the contracts enum ([api.md §5](./docs/spec/api.md)). 5xx responses carry only `code: INTERNAL` and the request ID: no message, no stack.
- **MUST** decide deliberately between an HTTP problem and a `failed` event. A problem found before the `202` is an HTTP problem; anything found later (after DNS) is a `failed` event.
- **MUST NOT** swallow errors. Every `catch` either handles the error into a known code, rethrows it, or logs it with context. An empty `catch {}` needs a comment explaining why.
- **SHOULD** throw `Error` subclasses (or return a result type) that carry a contracts code, rather than matching on message strings.

## 6. Async, cancellation and resources

- **MUST** thread an `AbortSignal` through every long operation in a Trace (DNS, Trace Source, polling, HTTP Check) and stop promptly when it fires. One `AbortController` per Trace enforces both `TRACE_TIMEOUT_MS` and `DELETE` (architecture §3.3).
- **MUST** release what you acquire on every path: concurrency slots and SSE subscriptions are freed in a `finally` or an `on('close')`, including on error and abort. Tests cover each terminal path.
- **MUST NOT** leave floating promises. Await them, or explicitly hand them to the Trace runner that owns them and catches their errors.
- **MUST** clear every timer and interval you start (heartbeats, polling, TTL expiry) when its owner ends.
- **SHOULD** remember state is in memory in a single process (ADR-0004): no module-level mutable state outside `store` and `limits`.

## 7. Frontend (`apps/web`)

- **MUST** let only `TraceStore` talk to the Trace endpoints (and only `HealthWarmup` to `/health`). Components read their signals and call their methods.
- **MUST** use Angular standalone components, signals and zoneless change detection. No NgModules, no `zone.js`, no RxJS-based state stores (RxJS for an `HttpClient` call is fine).
- **MUST** keep logic out of components: mapping a Trace to globe markers and arcs and computing replay positions happen in pure functions with unit tests. `GlobeViewComponent` is a thin adapter over globe.gl (ADR-0001).
- **MUST NOT** ask the browser for the Viewer's location: Voyager shows where a Trace was measured from, never where the Viewer is (#86, security §9).
- **SHOULD** build controls and overlays from Angular CDK + Tailwind; NGXUI is decorative only (ADR-0001).
- **SHOULD** keep the no-WebGL path working: the hop list must show the whole Trace without the globe (FR-27).

## 8. Testing (from [testing.md](./docs/spec/testing.md))

- **MUST** add or change tests in the same commit as the behaviour, written test-first (`/tdd`).
- **MUST** test behaviour through a module's public interface, not its private helpers or internal calls.
- **MUST NOT** call live services in CI (Globalping, MaxMind downloads, real DNS outside the `dns` module's own injected resolver). Use recorded fixtures, `undici` MockAgent, Fastify `inject` and the `FakeTraceSource`.
- **MUST** cover boundaries for rules with edges: first and last address of each blocked range and one outside; the plausibility check just inside and just outside the distance.
- **SHOULD** name tests after the behaviour in domain words (`rejects a Target with credentials`), not the function (`parse test 3`).

## 9. Logging and privacy (security §9)

- **MUST** log with pino JSON, with the request ID and (where there is one) the Trace ID.
- **MUST NOT** log a Viewer IP, except as the truncated salted hash. Never log secrets, tokens or full request headers.
- **SHOULD** log Phase durations, the Trace Source, the Origin's kind and codes, never where the Probe is (#86). That's what makes a production failure debuggable.

## 10. Config

- **MUST** read environment variables only in `config/` (API) or the build step that writes `config.json` (web), each validated with Zod. Every other module receives config as arguments.
- **MUST** add each new variable to `.env.example`, the env table in [architecture.md](./docs/spec/architecture.md), and `render.yaml` if it applies in production.
- **MUST** use the spike-confirmed values for defaults: `TRUST_PROXY_HOPS=3`, `DEFAULT_PROBE_LOCATION=Virginia+US` (Globalping `magic` joins terms with `+`).

## 11. Dependencies

- **SHOULD** prefer the platform and existing dependencies over a new package. A new runtime dependency needs a sentence in the PR explaining why.
- **MUST** commit the lockfile and use `npm ci` in CI and Docker.

## 12. Commits and PRs

- **MUST** keep one ticket per branch and reference the issue (`#15`) in commits.
- **MUST** record a hard-to-reverse decision as an ADR in `docs/adr/` in the same PR that makes it.
- **MUST** list every edit to `docs/spec/`, `GLOSSARY.md` or an ADR in the PR body under **Spec changes**, one line each, so the owner approves it on purpose. A spec edit nobody listed is a finding.
- **MUST NOT** drop or weaken an acceptance criterion, or a test case listed in `docs/spec/`, to fit the code. That is a change of scope, not a spec change: leave the doc as it is and ask on the issue. The reviewer reports such an edit as a finding even when it is listed.
- **SHOULD** keep diffs small enough to review in one sitting. If a ticket turns out large, split it.
