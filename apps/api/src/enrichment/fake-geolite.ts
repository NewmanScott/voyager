import { fileURLToPath } from 'node:url';

/**
 * MaxMind's public test databases (`apps/api/test-data/geolite2/`, see its README): made-up
 * networks and locations in the real GeoLite2 format, for tests, e2e and offline work. Never
 * production. Absolute paths, so they work from any working directory.
 */
export const GEOLITE_TEST_PATHS = {
  cityPath: fileURLToPath(new URL('../../test-data/geolite2/GeoLite2-City-Test.mmdb', import.meta.url)),
  asnPath: fileURLToPath(new URL('../../test-data/geolite2/GeoLite2-ASN-Test.mmdb', import.meta.url)),
};
