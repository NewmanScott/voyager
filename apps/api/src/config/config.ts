import { parseHttpUrl } from '@voyager/contracts';
import { z } from 'zod';

const exactOrigin = z
  .string()
  .refine((value) => parseHttpUrl(value)?.origin === value, {
    error: 'must be an exact origin such as https://voyager-web.onrender.com',
  });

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

const ConfigSchema = EnvSchema.transform((env) => ({
  nodeEnv: env.NODE_ENV,
  port: env.PORT,
  corsAllowedOrigins: env.CORS_ALLOWED_ORIGINS,
  trustProxyHops: env.TRUST_PROXY_HOPS,
  logLevel: env.LOG_LEVEL,
  /** The deployed git SHA, reported by `/health`. */
  version: env.GIT_SHA ?? env.RENDER_GIT_COMMIT ?? 'dev',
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
