import { createHash, randomBytes } from 'node:crypto';
import { CountryCode } from '@voyager/contracts';
import type { GeoDatabase } from '../enrichment/enrichment.js';

/**
 * The Viewer's country from their IP, as GeoLite2 answers it: not yet checked, or `null` when
 * nothing is known. The IP is the one Fastify derives through `TRUST_PROXY_HOPS`; client-sent
 * country headers are never read. It only chooses the Probe: it is never logged (#86).
 */
export type ViewerCountryLookup = (ip: string) => string | null;

/** The Viewer's country as the local GeoLite2 City knows it. Without the databases (development), none. */
export function geoLiteViewerCountry(geo: GeoDatabase): ViewerCountryLookup {
  return (ip) => geo.locate(ip).location.country;
}

/**
 * The Viewer's country for `ip`, or `null` when it is not known. A country that is not ISO 3166-1
 * alpha-2 counts as unknown, like no answer at all.
 */
export function findViewerCountry(lookup: ViewerCountryLookup, ip: string): CountryCode | null {
  const parsed = CountryCode.safeParse(lookup(ip));
  return parsed.success ? parsed.data : null;
}

/** How a Viewer appears in the logs: never their IP (security.md §9). */
export type ViewerHash = (ip: string) => string;

/**
 * The first 12 hex digits of sha256(salt + IP), with a random salt made once per process: lines
 * from one Viewer can be told apart within a run, but the IP cannot be recovered from them, nor
 * linked across restarts.
 */
export function createViewerHash(salt: Buffer = randomBytes(16)): ViewerHash {
  return (ip) => createHash('sha256').update(salt).update(ip).digest('hex').slice(0, 12);
}
