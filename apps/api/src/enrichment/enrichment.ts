import type { Destination, GeoPoint, Hop } from '@voyager/contracts';
import type { GeoLookup } from './geolite.js';
import { place } from './placement.js';

export { GeoLiteUnavailable, noGeoLite, openGeoLite, type GeoLitePaths, type GeoLookup, type GeoRecord } from './geolite.js';
export { place } from './placement.js';

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/**
 * A Responding Hop with its GeoLite2 network and location, and its placement: placed only with a
 * city-level point its RTT allows from `origin` (architecture.md §3.4). Silent and Internal Hops are
 * never enriched, so only a Responding Hop is accepted.
 */
export function enrichHop(hop: RespondingHop, geo: GeoLookup, origin: GeoPoint | null): RespondingHop {
  const { network, location } = geo.lookup(hop.ip);
  return { ...hop, enriched: true, network, location, placement: place(location, hop.rtt.minMs, origin) };
}

/** The Destination with its GeoLite2 network and location. It is always shown, so it has no placement. */
export function enrichDestination(destination: Destination, geo: GeoLookup): Destination {
  const { network, location } = geo.lookup(destination.ip);
  return { ...destination, network, location };
}
