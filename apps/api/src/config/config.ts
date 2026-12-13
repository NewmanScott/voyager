import { z } from 'zod';

const exactOrigin = z.string().refine(
  (value) => {
    try {
      const url = new URL(value);
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
    } catch {
      return false;
    }
  },
  { error: 'must be an exact origin such as https://voyager-web.onrender.com' },
);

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
});

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  corsAllowedOrigins: string[];
  trustProxyHops: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** The deployed git SHA, reported by `/health`. */
  version: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Checks the environment with Zod. Throws a `ConfigError` naming every bad variable. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.') || '(env)'}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid environment:\n${problems.join('\n')}`);
  }
  const e = result.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    corsAllowedOrigins: e.CORS_ALLOWED_ORIGINS,
    trustProxyHops: e.TRUST_PROXY_HOPS,
    logLevel: e.LOG_LEVEL,
    version: e.GIT_SHA ?? e.RENDER_GIT_COMMIT ?? 'dev',
  };
}
