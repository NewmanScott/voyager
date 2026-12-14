import { CountryCode } from '@voyager/contracts';

/**
 * The Viewer's country from their IP, as the lookup (GeoLite2, from #21) answers it: not yet
 * checked, or `null` when nothing is known. The IP is the one Fastify derives through
 * `TRUST_PROXY_HOPS`; client-sent country headers are never read.
 */
export type ViewerCountryLookup = (ip: string) => string | null;

/**
 * Knows no Viewer's country. Used until GeoLite2 arrives with Enrichment (#21), so every Trace
 * measures from `DEFAULT_PROBE_LOCATION` with `PROBE_LOCATION_FALLBACK`.
 */
export const unknownViewerCountry: ViewerCountryLookup = () => null;

/**
 * The Viewer's country for `ip`, parsed: an answer that is not an ISO 3166-1 alpha-2 code counts
 * as unknown (`null`), like no answer at all.
 */
export function findViewerCountry(lookup: ViewerCountryLookup, ip: string): CountryCode | null {
  const parsed = CountryCode.safeParse(lookup(ip));
  return parsed.success ? parsed.data : null;
}
