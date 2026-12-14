import type { Destination, GeoPoint, Hop } from '@voyager/contracts';
import type { GeoDatabase } from './geolite.js';
import { hostnameLocation } from './hostname.js';
import { placeHop, type IpmapAnswer } from './placement.js';

export { GeoLiteUnavailable, noGeoLite, openGeoLite, type GeoDatabase } from './geolite.js';
export { createIpmap, ipmapAnswer, noIpmap, type Ipmap, type IpmapLookup } from './ipmap.js';
export type { IpmapAnswer } from './placement.js';

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** What enrichment needs to know about the whole Trace, the same for each of its Hops. */
export interface TraceContext {
  /** The Origin's point, or `null` when it has none: the latency vs location check is then skipped. */
  origin: GeoPoint | null;
  /**
   * The Destination's IP. A plain string: `enrichment` imports no other module (architecture.md
   * §3.1), so it cannot take `ip-policy`'s `AllowedIp`.
   */
  destinationIp: string;
}

/**
 * A Responding Hop with its GeoLite2 network, and its location and placement from the first source
 * whose city-level point its RTT allows from the Origin: RIPE IPmap, the city code in its hostname,
 * then GeoLite2 (architecture.md §3.4). The Hop whose IP is the Destination's is the Destination Hop,
 * the only one that can be anycast (#49). Silent and Internal Hops are never enriched, so only a
 * Responding Hop is accepted.
 */
export function enrichHop(hop: RespondingHop, geo: GeoDatabase, ipmap: IpmapAnswer, { origin, destinationIp }: TraceContext): RespondingHop {
  const { network, location: geolite } = geo.locate(hop.ip);
  const answers = { ipmap, hostname: hostnameLocation(hop.hostname), geolite };
  const { location, placement } = placeHop(answers, { rttMinMs: hop.rtt.minMs, isDestinationHop: hop.ip === destinationIp }, origin);
  return { ...hop, enriched: true, network, location, placement };
}

/**
 * The Destination with its GeoLite2 network and location, labelled anycast when IPmap finds it so.
 * It is always shown, so it has no placement.
 */
export function enrichDestination(destination: Destination, geo: GeoDatabase, ipmap: IpmapAnswer): Destination {
  return { ...destination, ...geo.locate(destination.ip), anycast: ipmap.kind === 'anycast' };
}
