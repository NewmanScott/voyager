import type { Target } from '@voyager/contracts';

/** URL rules found so far (security.md §3). #17 completes them with their own codes. */
export type TargetOutcome =
  | { ok: true; target: Target; path: string }
  | { ok: false; code: 'INVALID_URL' };

const MAX_URL_LENGTH = 2048;
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;

/** Parses and normalises the URL a Viewer submitted. Pure: no DNS, no network. */
export function parseTarget(input: string): TargetOutcome {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return { ok: false, code: 'INVALID_URL' };
  let url: URL;
  try {
    url = new URL(HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    // WHATWG URL throws on anything unparseable: that is exactly INVALID_URL.
    return { ok: false, code: 'INVALID_URL' };
  }
  const scheme = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : null;
  if (scheme === null || url.hostname.length === 0) return { ok: false, code: 'INVALID_URL' };
  url.hash = '';
  return {
    ok: true,
    target: { url: url.href, hostname: url.hostname, scheme },
    path: `${url.pathname}${url.search}`,
  };
}
