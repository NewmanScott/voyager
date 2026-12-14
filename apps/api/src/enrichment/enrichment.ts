import type { Destination, GeoPoint, Hop } from '@voyager/contracts';
import type { GeoDatabase } from './geolite.js';
import { hostnameLocation } from './hostname.js';
import { placeHop, type IpmapAnswer } from './placement.js';

export { GeoLiteUnavailable, noGeoLite, openGeoLite, type GeoDatabase } from './geolite.js';
export { createIpmap, ipmapAnswer, noIpmap, type Ipmap, type IpmapLookup } from './ipmap.js';
export type { IpmapAnswer } from './placement.js';

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** IPmap with no usable answer: how an anycast answer for any Hop but the Destination's is read. */
const NO_IPMAP_ANSWER: IpmapAnswer = { kind: 'none' };

/**
 * A Responding Hop with its GeoLite2 network, and its location and placement from the first source
 * whose city-level point its RTT allows from `origin`: RIPE IPmap, the city code in its hostname,
 * then GeoLite2 (architecture.md §3.4). Only the Destination can be anycast: the Destination Hop
 * (the one whose IP is `destinationIp`) is never placed when IPmap finds it anycast, while for any
 * other Hop that answer counts as no IPmap answer (#49). Silent and Internal Hops are never
 * enriched, so only a Responding Hop is accepted.
 */
export function enrichHop(
  hop: RespondingHop,
  geo: GeoDatabase,
  ipmap: IpmapAnswer,
  origin: GeoPoint | null,
  destinationIp: string,
): RespondingHop {
  const { network, location: geolite } = geo.locate(hop.ip);
  const answer = ipmap.kind === 'anycast' && hop.ip !== destinationIp ? NO_IPMAP_ANSWER : ipmap;
  const { location, placement } = placeHop({ ipmap: answer, hostname: hostnameLocation(hop.hostname), geolite }, hop.rtt.minMs, origin);
  return { ...hop, enriched: true, network, location, placement };
}

/**
 * The Destination with its GeoLite2 network and location, labelled anycast when IPmap finds it so.
 * It is always shown, so it has no placement.
 */
export function enrichDestination(destination: Destination, geo: GeoDatabase, ipmap: IpmapAnswer): Destination {
  return { ...destination, ...geo.locate(destination.ip), anycast: ipmap.kind === 'anycast' };
}
