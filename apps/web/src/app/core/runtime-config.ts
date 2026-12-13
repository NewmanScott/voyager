import { InjectionToken } from '@angular/core';
import { z } from 'zod';

const httpUrl = z
  .string()
  .refine(
    (value) => {
      try {
        const { protocol } = new URL(value);
        return protocol === 'https:' || protocol === 'http:';
      } catch {
        return false;
      }
    },
    { error: 'must be an absolute http(s) URL' },
  )
  .transform((value) => value.replace(/\/+$/, ''));

/** The contents of `config.json`, written at build time and loaded before the app starts. */
export const RuntimeConfig = z.object({ apiBaseUrl: httpUrl });
export type RuntimeConfig = z.infer<typeof RuntimeConfig>;

export const RUNTIME_CONFIG = new InjectionToken<RuntimeConfig>('RUNTIME_CONFIG');

function describeIssues(error: z.ZodError, rename: (path: string) => string): string {
  return error.issues
    .map((issue) => `${rename(issue.path.join('.'))}: ${issue.message}`)
    .join('; ');
}

/** Build time: turns the build environment into the `config.json` contents. Throws if unusable. */
export function runtimeConfigFromEnv(env: Record<string, string | undefined>): RuntimeConfig {
  const result = RuntimeConfig.safeParse({ apiBaseUrl: env['API_BASE_URL'] });
  if (!result.success) {
    throw new Error(
      `Invalid web build environment: ${describeIssues(result.error, () => 'API_BASE_URL')}`,
    );
  }
  return result.data;
}

/** Start-up: checks the fetched `config.json`. Throws if unusable. */
export function parseRuntimeConfig(json: unknown): RuntimeConfig {
  const result = RuntimeConfig.safeParse(json);
  if (!result.success) {
    throw new Error(`Invalid config.json: ${describeIssues(result.error, (p) => p || '(root)')}`);
  }
  return result.data;
}
