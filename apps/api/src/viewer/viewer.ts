import { CountryCode, roundViewerPoint, type GeoLocation, type ViewerLocation } from '@voyager/contracts';
import type { GeoDatabase } from '../enrichment/enrichment.js';

/**
 * The Viewer's country from their IP, as GeoLite2 answers it: not yet checked, or `null` when
 * nothing is known. The IP is the one Fastify derives through `TRUST_PROXY_HOPS`; client-sent
 * country headers are never read.
 */
export type ViewerCountryLookup = (ip: string) => string | null;

/**
 * Where the Viewer's IP is, as GeoLite2 City answers it: not yet rounded. Only a city-level answer
 * has a point; without the databases (development) nothing is known.
 */
export type ViewerLocationLookup = (ip: string) => GeoLocation;

/** The Viewer's country as GeoLite2 City knows it. Without the databases (development), none. */
export function geoLiteViewerCountry(geo: GeoDatabase): ViewerCountryLookup {
  return (ip) => geo.locate(ip).location.country;
}

/** The Viewer Location as GeoLite2 City knows it. GeoLite2 only: never RIPE IPmap (security.md §9). */
export function geoLiteViewerLocation(geo: GeoDatabase): ViewerLocationLookup {
  return (ip) => geo.locate(ip).location;
}

/**
 * The Viewer's country for `ip`, parsed: an answer that is not an ISO 3166-1 alpha-2 code counts
 * as unknown (`null`), like no answer at all.
 */
export function findViewerCountry(lookup: ViewerCountryLookup, ip: string): CountryCode | null {
  const parsed = CountryCode.safeParse(lookup(ip));
  return parsed.success ? parsed.data : null;
}

/**
 * The Viewer Location of `ip` (`GET /viewer-location`): its point rounded to 0.1° here, on the
 * server (FR-26), and a country that is not ISO 3166-1 alpha-2 counted as unknown.
 */
export function findViewerLocation(lookup: ViewerLocationLookup, ip: string): ViewerLocation {
  const { city, country, point, accuracyRadiusKm } = lookup(ip);
  const parsedCountry = CountryCode.safeParse(country);
  return {
    source: 'ip',
    city,
    country: parsedCountry.success ? parsedCountry.data : null,
    point: point === null ? null : roundViewerPoint(point),
    accuracyRadiusKm,
  };
}
