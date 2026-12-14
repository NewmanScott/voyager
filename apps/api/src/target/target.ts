import { checkTargetUrl, type Target, type TargetProblemCode, type TargetRulesOptions } from '@voyager/contracts';
import { classify, type AllowedIp } from '../ip-policy/ip-policy.js';

export type { AllowedIp } from '../ip-policy/ip-policy.js';

/**
 * How a Target's Destination is found: an allowed IPv4-literal Target is its own Destination, so
 * DNS is skipped (security.md §4); any other Target is resolved by DNS.
 */
export type DestinationLookup = { by: 'dns' } | { by: 'ipLiteral'; destinationIp: AllowedIp };

export type TargetOutcome =
  | {
      ok: true;
      target: Target;
      /** Path and query, kept for the HTTP Check (security.md §3.6). */
      path: string;
      lookup: DestinationLookup;
    }
  | { ok: false; code: TargetProblemCode; message: string };

/**
 * Parses and normalises the URL a Viewer submitted. Applies every URL rule (shared with the
 * browser's pre-check), then the IP policy to an IP-literal hostname. Pure: no DNS, no network.
 */
export function parseTarget(input: string, options: TargetRulesOptions): TargetOutcome {
  const checked = checkTargetUrl(input, options);
  if (!checked.ok) return checked;
  const { url, hostname, scheme, ipv4Literal } = checked;
  let lookup: DestinationLookup = { by: 'dns' };
  if (ipv4Literal) {
    const classified = classify(hostname);
    if (!classified.allowed) {
      return {
        ok: false,
        code: 'BLOCKED_DESTINATION',
        message: `${hostname} is a private or reserved address, which Voyager does not trace.`,
      };
    }
    lookup = { by: 'ipLiteral', destinationIp: classified.ip };
  }
  return {
    ok: true,
    target: { url: url.href, hostname, scheme },
    path: `${url.pathname}${url.search}`,
    lookup,
  };
}
