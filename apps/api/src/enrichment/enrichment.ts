import type { DelegationReply, Destination, GeoLocation, Hop, RawDelegationReply } from '@voyager/contracts';
import type { CountryEdges } from './countries.js';
import type { GeoDatabase } from './geolite.js';
import { hostnameLocation } from './hostname.js';
import { ipmapAnswer, type IpmapLookup } from './ipmap.js';
import { place, type IpmapAnswer, type Reference } from './placement.js';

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
  const { location, placement } = place(answers, { rttMinMs: hop.rtt.minMs, anycastUnplaced: hop.ip === destinationIp }, reference, countries);
  return { ...hop, enriched: true, network, location, placement };
}

/** Where a name server with no public address is: nowhere known. */
const NOWHERE: GeoLocation = { city: null, country: null, point: null, accuracyRadiusKm: null };

/**
 * A name server's reply on the Delegation Path with its location and placement, placed as a Hop is
 * from its address, its name and its reply time (#94). It is never placed when IPmap finds it
 * anycast, so none is placed when IPmap was unavailable: none can then be known not to be anycast.
 * `publicIp` is the reply's address once `ip-policy` has allowed it, or `null`: a name server with
 * no public address has no location and is never looked up.
 */
export function enrichDelegationReply<Reply extends RawDelegationReply>(
  reply: Reply,
  publicIp: string | null,
  geo: GeoDatabase,
  ipmap: IpmapLookup,
  { reference, countries }: Omit<TraceContext, 'destinationIp'>,
): Reply & Pick<DelegationReply, 'location' | 'placement'> {
  if (publicIp === null || !ipmap.ok) return { ...reply, location: NOWHERE, placement: { placed: false, reason: 'no-location' } };
  const answers = { ipmap: ipmapAnswer(ipmap, publicIp), hostname: hostnameLocation(reply.server), geolite: geo.locate(publicIp).location };
  return { ...reply, ...place(answers, { rttMinMs: reply.timeMs, anycastUnplaced: true }, reference, countries) };
}

/**
 * The Destination with its GeoLite2 network and location, labelled anycast when IPmap finds it so.
 * It is always shown, so it has no placement.
 */
export function enrichDestination(destination: Destination, geo: GeoDatabase, ipmap: IpmapAnswer): Destination {
  return { ...destination, ...geo.locate(destination.ip), anycast: ipmap.kind === 'anycast' };
}
