import { parseHttpUrl, TraceSourceKind } from '@voyager/contracts';
import { z } from 'zod';

const exactOrigin = z
  .string()
  .refine((value) => parseHttpUrl(value)?.origin === value, {
    error: 'must be an exact origin such as https://voyager-web.onrender.com',
  });

/** A bare hostname such as voyager-api.onrender.com: no scheme, port or path. Lowercased. */
const hostname = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .refine((value) => parseHttpUrl(`https://${value}`)?.host === value, {
    error: 'must be a bare hostname such as voyager-api.onrender.com',
  });

/** An http(s) URL, without a trailing slash so paths can be appended. */
const apiUrl = z
  .string()
  .refine((value) => parseHttpUrl(value) !== undefined, { error: 'must be an http(s) URL such as https://api.globalping.io/v1' })
  .transform((value) => value.replace(/\/+$/, ''));

const positiveInt = z.coerce.number().int().positive();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ALLOWED_ORIGINS: z
    .string({ error: 'is required (comma-separated exact origins)' })
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    )
    .pipe(z.array(exactOrigin).min(1)),
  // Spike 0001: Render sidecar, Render internal, Cloudflare edge. Harmless locally (no X-Forwarded-For).
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(3),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  GIT_SHA: z.string().min(1).optional(),
  RENDER_GIT_COMMIT: z.string().min(1).optional(),
  TRACE_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  HTTP_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  DELEGATION_PATH_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  TRACE_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  API_HOSTNAME: hostname.optional(),
  RENDER_EXTERNAL_HOSTNAME: hostname.optional(),
  // `fake` plays back recorded fixtures, for tests and offline work; it is never a fallback
  // (ADR-0002). `local` is not built (ADR-0002), so it is refused here.
  TRACE_SOURCE: TraceSourceKind.exclude(['local']).default('globalping'),
  // Which recording (packages/contracts/fixtures/recordings/<name>.json) the fake plays back. A
  // plain name only, so it can never point outside that folder.
  FAKE_RECORDING: z
    .string()
    .regex(/^[a-z0-9-]+$/, { error: 'must be a recording name such as reachable' })
    .default('reachable'),
  // `true` answers DNS from the recorded zone (FAKE_DNS_ZONE) instead of the system resolver, so a
  // hostname Target plays back with no real lookup, as e2e needs. Only beside the fake Trace Source.
  FAKE_DNS: z.enum(['true', 'false']).default('false'),
  GLOBALPING_API_URL: apiUrl.default('https://api.globalping.io/v1'),
  // Optional secret: without it Globalping is called unauthenticated, with lower limits. Empty
  // (as in .env.example) means unset.
  GLOBALPING_TOKEN: z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? null : value.trim())),
  // A Globalping `magic` location. Terms join with `+`: a comma matches no Probe (spike 0001).
  DEFAULT_PROBE_LOCATION: z
    .string()
    .trim()
    .min(1)
    .refine((value) => !value.includes(','), { error: 'join terms with + (e.g. Virginia+US); a comma matches no Probe' })
    .default('Virginia+US'),
  // GeoLite2 City and ASN. The defaults are where the Docker image puts them (apps/api/Dockerfile).
  GEOLITE2_CITY_PATH: z.string().trim().min(1).default('/data/GeoLite2-City.mmdb'),
  GEOLITE2_ASN_PATH: z.string().trim().min(1).default('/data/GeoLite2-ASN.mmdb'),
  // RIPE IPmap, the first placement source (ADR-0006). `false` switches it off with no code deployed.
  IPMAP_ENABLED: z.enum(['true', 'false']).default('true'),
  // The abuse limits (security.md §7). Only accepted Traces count towards them.
  LIMIT_TRACES_RUNNING_PER_IP: positiveInt.default(1),
  LIMIT_TRACES_PER_IP_PER_MINUTE: positiveInt.default(3),
  LIMIT_TRACES_PER_IP_PER_HOUR: positiveInt.default(20),
  LIMIT_TRACES_PER_HOUR: positiveInt.default(200),
  LIMIT_STREAMS_PER_IP: positiveInt.default(3),
  BODY_LIMIT_BYTES: positiveInt.default(4096),
  TRACE_STORE_CAPACITY: positiveInt.default(500),
}).refine((env) => !(env.NODE_ENV === 'production' && env.TRACE_SOURCE === 'fake'), {
  // A played-back Route shown as a real one would misrepresent it (ADR-0002).
  path: ['TRACE_SOURCE'],
  error: 'fake is for development and tests only, never production',
}).refine((env) => env.FAKE_DNS === 'false' || env.TRACE_SOURCE === 'fake', {
  // A recorded answer beside a real Route would draw the Route to a Destination it never reached.
  path: ['FAKE_DNS'],
  error: 'FAKE_DNS=true needs TRACE_SOURCE=fake',
});

const ConfigSchema = EnvSchema.transform((env) => ({
  nodeEnv: env.NODE_ENV,
  port: env.PORT,
  corsAllowedOrigins: env.CORS_ALLOWED_ORIGINS,
  trustProxyHops: env.TRUST_PROXY_HOPS,
  logLevel: env.LOG_LEVEL,
  /** The deployed git SHA, reported by `/health`. */
  version: env.GIT_SHA ?? env.RENDER_GIT_COMMIT ?? 'dev',
  /** A Trace is aborted after this long (architecture.md §3.3). */
  traceTimeoutMs: env.TRACE_TIMEOUT_MS,
  /** The HTTP Check's own budget: past it, the Trace goes on without it (security.md §7). */
  httpCheckTimeoutMs: env.HTTP_CHECK_TIMEOUT_MS,
  /** The Delegation Path's own time limit, from `tracing`: past it, the Trace goes on without one (#100). */
  delegationPathTimeoutMs: env.DELEGATION_PATH_TIMEOUT_MS,
  /** A finished Trace is kept this long, then forgotten (ADR-0004). */
  traceTtlMs: env.TRACE_TTL_SECONDS * 1000,
  /** The API's own public hostname, rejected as a Target (security.md §3.7). `null` when unknown. */
  apiHostname: env.API_HOSTNAME ?? env.RENDER_EXTERNAL_HOSTNAME ?? null,
  /** Which Trace Source discovers every Route (ADR-0002). */
  traceSource: env.TRACE_SOURCE,
  /** The recording `TRACE_SOURCE=fake` plays back. */
  fakeRecording: env.FAKE_RECORDING,
  /** DNS answers from the recorded zone instead of the system resolver (`TRACE_SOURCE=fake` only). */
  fakeDns: env.FAKE_DNS === 'true',
  /** How `GlobalpingTraceSource` reaches Globalping and where it measures from by default. */
  globalping: {
    apiUrl: env.GLOBALPING_API_URL,
    /** A secret: never logged. */
    token: env.GLOBALPING_TOKEN,
    defaultProbeLocation: env.DEFAULT_PROBE_LOCATION,
  },
  /** The GeoLite2 databases Enrichment reads. In production the API refuses to start without them. */
  geolite: { cityPath: env.GEOLITE2_CITY_PATH, asnPath: env.GEOLITE2_ASN_PATH },
  /** Whether Enrichment asks RIPE IPmap before GeoLite2 (ADR-0006). */
  ipmap: { enabled: env.IPMAP_ENABLED === 'true' },
  /** What one IP, and everyone together, may do (security.md §7). */
  limits: {
    runningPerIp: env.LIMIT_TRACES_RUNNING_PER_IP,
    perIpPerMinute: env.LIMIT_TRACES_PER_IP_PER_MINUTE,
    perIpPerHour: env.LIMIT_TRACES_PER_IP_PER_HOUR,
    perHour: env.LIMIT_TRACES_PER_HOUR,
    streamsPerIp: env.LIMIT_STREAMS_PER_IP,
  },
  /** The largest request body the API reads; a bigger one is refused with 413. */
  bodyLimitBytes: env.BODY_LIMIT_BYTES,
  /** The most Traces kept in memory at once (security.md §7). */
  traceStoreCapacity: env.TRACE_STORE_CAPACITY,
}));

export type Config = z.output<typeof ConfigSchema>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Checks the environment with Zod. Throws a `ConfigError` naming every bad variable. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.') || '(env)'}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid environment:\n${problems.join('\n')}`);
  }
  return result.data;
}
