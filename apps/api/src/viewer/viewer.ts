import { CountryCode } from '@voyager/contracts';
import type { GeoDatabase } from '../enrichment/enrichment.js';

/**
 * The Viewer's country from their IP, as GeoLite2 answers it: not yet checked, or `null` when
 * nothing is known. The IP is the one Fastify derives through `TRUST_PROXY_HOPS`; client-sent
 * country headers are never read.
 */
export type ViewerCountryLookup = (ip: string) => string | null;

/** The Viewer's country as GeoLite2 City knows it. Without the databases (development), none. */
export function geoLiteViewerCountry(geo: GeoDatabase): ViewerCountryLookup {
  return (ip) => geo.locate(ip).location.country;
}

/**
 * The Viewer's country for `ip`, parsed: an answer that is not an ISO 3166-1 alpha-2 code counts
 * as unknown (`null`), like no answer at all.
 */
export function findViewerCountry(lookup: ViewerCountryLookup, ip: string): CountryCode | null {
  const parsed = CountryCode.safeParse(lookup(ip));
  return parsed.success ? parsed.data : null;
}
