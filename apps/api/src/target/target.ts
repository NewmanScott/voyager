import { checkTargetUrl, type Target, type TargetRuleCode, type TargetRulesOptions } from '@voyager/contracts';
import { classify } from '../ip-policy/ip-policy.js';

export type TargetOutcome =
  | {
      ok: true;
      target: Target;
      /** Path and query, kept for the HTTP Check (security.md §3.6). */
      path: string;
      /** Set when the Target is an allowed IPv4 literal: it is the Destination, and DNS is skipped. */
      destinationIp: string | null;
    }
  | { ok: false; code: TargetRuleCode | 'BLOCKED_DESTINATION'; message: string };

/**
 * Parses and normalises the URL a Viewer submitted. Applies every URL rule (shared with the
 * browser's pre-check), then the IP policy to an IP-literal hostname. Pure: no DNS, no network.
 */
export function parseTarget(input: string, options: TargetRulesOptions): TargetOutcome {
  const checked = checkTargetUrl(input, options);
  if (!checked.ok) return checked;
  const { url, hostname, scheme, ipv4Literal } = checked;
  if (ipv4Literal && !classify(hostname).allowed) {
    return {
      ok: false,
      code: 'BLOCKED_DESTINATION',
      message: `${hostname} is a private or reserved address, which Voyager does not trace.`,
    };
  }
  return {
    ok: true,
    target: { url: url.href, hostname, scheme },
    path: `${url.pathname}${url.search}`,
    destinationIp: ipv4Literal ? hostname : null,
  };
}
