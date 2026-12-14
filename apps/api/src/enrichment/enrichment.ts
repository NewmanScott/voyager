import type { Destination, GeoPoint, Hop } from '@voyager/contracts';
import type { GeoDatabase } from './geolite.js';
import { place } from './placement.js';

export { GeoLiteUnavailable, noGeoLite, openGeoLite, type GeoDatabase } from './geolite.js';

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** `subject` with the GeoLite2 network and location of its IP. */
function located<T extends { ip: string }>(subject: T, geo: GeoDatabase): T {
  return { ...subject, ...geo.locate(subject.ip) };
}

/**
 * A Responding Hop with its GeoLite2 network and location, and its placement: placed only with a
 * city-level point its RTT allows from `origin` (architecture.md §3.4). Silent and Internal Hops are
 * never enriched, so only a Responding Hop is accepted.
 */
export function enrichHop(hop: RespondingHop, geo: GeoDatabase, origin: GeoPoint | null): RespondingHop {
  const enriched = located(hop, geo);
  return { ...enriched, enriched: true, placement: place(enriched.location, hop.rtt.minMs, origin) };
}

/** The Destination with its GeoLite2 network and location. It is always shown, so it has no placement. */
export function enrichDestination(destination: Destination, geo: GeoDatabase): Destination {
  return located(destination, geo);
}
