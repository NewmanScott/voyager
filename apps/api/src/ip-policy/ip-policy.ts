import ipaddr from 'ipaddr.js';

/**
 * Blocked IPv4 ranges (security.md §4), checked in order: a range that lies inside another comes
 * first, so an address is reported as its most specific range.
 */
const BLOCKED_RANGES = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '255.255.255.255/32',
  '240.0.0.0/4',
].map((cidr) => ({ cidr, range: ipaddr.IPv4.parseCIDR(cidr) }));

declare const allowedIpBrand: unique symbol;

/**
 * An IPv4 address (dotted quad) that `classify()` allowed: the only kind of address a Trace may
 * act on (security.md §4). Only `classify()` makes one, so the type checker rejects a plain string.
 */
export type AllowedIp = string & { readonly [allowedIpBrand]: true };

/**
 * `ip` is the allowed address as a dotted quad (an IPv4-mapped IPv6 address becomes its IPv4 part).
 * `range` is the blocked range the address falls in, or `null` when it can't be classified.
 */
export type IpClassification = { allowed: true; ip: AllowedIp } | { allowed: false; range: string | null };

const UNCLASSIFIABLE: IpClassification = { allowed: false, range: null };

/** Strict dotted-quad: four decimal octets, no leading zeros, nothing else. */
const DOTTED_QUAD = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function toIPv4(ip: string): ipaddr.IPv4 | null {
  if (DOTTED_QUAD.test(ip)) return ipaddr.IPv4.parse(ip);
  if (!ipaddr.IPv6.isValid(ip)) return null;
  const v6 = ipaddr.IPv6.parse(ip);
  return v6.isIPv4MappedAddress() ? v6.toIPv4Address() : null;
}

/**
 * Classifies an IP as allowed (public) or blocked. Pure, and fails closed:
 * anything that isn't a valid IPv4 address (or IPv4-mapped IPv6) is blocked.
 */
export function classify(ip: string): IpClassification {
  const v4 = toIPv4(ip);
  if (v4 === null) return UNCLASSIFIABLE;
  const blocked = BLOCKED_RANGES.find(({ range }) => v4.match(range));
  if (blocked) return { allowed: false, range: blocked.cidr };
  // The one place an AllowedIp is made: the address has just passed every blocked range.
  return { allowed: true, ip: v4.toString() as AllowedIp };
}
