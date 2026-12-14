/**
 * The Viewer's country (ISO 3166-1 alpha-2) from their IP, or `null` when nothing is known. The IP
 * is the one Fastify derives through `TRUST_PROXY_HOPS`; client-sent country headers are never read.
 */
export type ViewerCountryLookup = (ip: string) => string | null;

/**
 * Knows no Viewer's country. Used until GeoLite2 arrives with Enrichment (#21), so every Trace
 * measures from `DEFAULT_PROBE_LOCATION` with `PROBE_LOCATION_FALLBACK`.
 */
export const unknownViewerCountry: ViewerCountryLookup = () => null;
