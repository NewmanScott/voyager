import type { Destination, Hop } from '@voyager/contracts';
import type { CountryEdges } from './countries.js';
import type { GeoDatabase } from './geolite.js';
import { hostnameLocation } from './hostname.js';
import { placeHop, type IpmapAnswer, type Reference } from './placement.js';

export { loadCountryEdges, noCountryEdges, type CountryEdges } from './countries.js';
export { GeoLiteUnavailable, noGeoLite, openGeoLite, type GeoDatabase } from './geolite.js';
export { createIpmap, ipmapAnswer, noIpmap, type Ipmap, type IpmapLookup } from './ipmap.js';
export { referenceFor, type CheckedOrigin, type IpmapAnswer, type IpmapEvidence, type Reference } from './placement.js';

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** What enrichment needs to know about the whole Trace, the same for each of its Hops. */
export interface TraceContext {
  /**
   * Where the latency vs location check is made from: the Origin's stated point, or a Hop's
   * location when the Origin is doubtful (`referenceFor`). `null` when the Origin has no point: the
   * check is then skipped.
   */
  reference: Reference | null;
  /**
   * The Destination's IP. A plain string: `enrichment` imports no other module (architecture.md
   * §3.1), so it cannot take `ip-policy`'s `AllowedIp`.
   */
  destinationIp: string;
  /** The country shapes a country-only location's nearest edge is checked against (#45). */
  countries: CountryEdges;
}

/**
 * A Responding Hop with its GeoLite2 network, and its location and placement from the first source
 * whose city-level point its RTT allows from the Trace's Reference: RIPE IPmap, the city code in its hostname,
 * then GeoLite2 (architecture.md §3.4). The Hop whose IP is the Destination's is the Destination Hop,
 * the only one that can be anycast (#49). Silent and Internal Hops are never enriched, so only a
 * Responding Hop is accepted.
 */
export function enrichHop(hop: RespondingHop, geo: GeoDatabase, ipmap: IpmapAnswer, { reference, destinationIp, countries }: TraceContext): RespondingHop {
  const { network, location: geolite } = geo.locate(hop.ip);
  const answers = { ipmap, hostname: hostnameLocation(hop.hostname), geolite };
  const { location, placement } = placeHop(answers, { rttMinMs: hop.rtt.minMs, isDestinationHop: hop.ip === destinationIp }, reference, countries);
  return { ...hop, enriched: true, network, location, placement };
}

/**
 * The Destination with its GeoLite2 network and location, labelled anycast when IPmap finds it so.
 * It is always shown, so it has no placement.
 */
export function enrichDestination(destination: Destination, geo: GeoDatabase, ipmap: IpmapAnswer): Destination {
  return { ...destination, ...geo.locate(destination.ip), anycast: ipmap.kind === 'anycast' };
}
