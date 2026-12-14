import { z } from 'zod';
import type { GeoLocation } from '@voyager/contracts';
import airportsJson from './data/airports.json' with { type: 'json' };

/** A code's place: `[lat, lng, city, ISO 3166-1 alpha-2 country]`. */
const Place = z.tuple([z.number(), z.number(), z.string(), z.string()]);
type Place = z.infer<typeof Place>;

/** IATA code → its airport's place: the shape of `data/airports.json`. */
export type AirportCodes = Readonly<Record<string, Place>>;

/** OurAirports' large and medium airports with an IATA code, built by `scripts/build-airports.ts`. */
const AIRPORTS: AirportCodes = z.record(z.string(), Place).parse(airportsJson);

/**
 * Metro codes carriers use that are not airports, at the city's centre. They win over an airport
 * with the same code (#44).
 */
const METROS: AirportCodes = {
  CHI: [41.88, -87.63, 'Chicago', 'US'],
  NYC: [40.71, -74.01, 'New York', 'US'],
  WDC: [38.9, -77.04, 'Washington', 'US'],
  TOR: [43.65, -79.38, 'Toronto', 'CA'],
  LON: [51.51, -0.13, 'London', 'GB'],
  PAR: [48.86, 2.35, 'Paris', 'FR'],
  TYO: [35.68, 139.69, 'Tokyo', 'JP'],
};

/** A code names a city, not a Hop's exact place: it is placed this far around the city point. */
const ACCURACY_RADIUS_KM = 50;

/**
 * One pattern per carrier, anchored to the end of the hostname, whose first group is the 3-letter
 * code in the one place that carrier puts it (#44). Carriers whose names hold place names or CLLI
 * codes rather than IATA codes (level3.net, ntt.net) are left out (spike 0002 §2).
 */
const CARRIER_PATTERNS: readonly RegExp[] = [
  // Arelion: chi-bb2-link.ip.twelve99.net, the leading letters of the first label.
  /^([a-z]{3})-[a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:twelve99|telia)\.net$/,
  // Cogent: be3150.rcr71.buf03.atlas.cogentco.com, the label before `atlas`.
  /(?:^|\.)([a-z]{3})\d*\.atlas\.cogentco\.com$/,
  // Hurricane Electric: core1.chi1.he.net, the label after `coreN`.
  /(?:^|\.)core\d+\.([a-z]{3})\d*\.he\.net$/,
  // Zayo: ae6.mpr1.tor3.ca.zip.zayo.com, the label before `<cc>.zip.zayo.com`.
  /(?:^|\.)([a-z]{3})\d*\.[a-z]{2}\.zip\.zayo\.com$/,
  // GTT: ae0.cr0-chi1.ip4.gtt.net, after `crN-` in the second label.
  /^[a-z0-9-]+\.cr\d+-([a-z]{3})\d*\.ip[46]\.gtt\.net$/,
];

/** The code a carrier put in `hostname`, upper-cased, or `null` when it is not a known carrier's. */
function carrierCode(hostname: string): string | null {
  const name = hostname.toLowerCase().replace(/\.$/, '');
  for (const pattern of CARRIER_PATTERNS) {
    const code = pattern.exec(name)?.[1];
    if (code !== undefined) return code.toUpperCase();
  }
  return null;
}

/**
 * Where a Hop's hostname says it is (architecture.md §3.4): the city of the metro or IATA airport
 * code an allowed carrier put in it, with a 50 km radius. `null` for no hostname, a hostname from
 * another carrier or with no code where its carrier puts one, or a code that names no known place.
 * `airports` is for tests. Pure: the data is read once, when the module loads.
 */
export function hostnameLocation(hostname: string | null, airports: AirportCodes = AIRPORTS): GeoLocation | null {
  const code = hostname === null ? null : carrierCode(hostname);
  if (code === null) return null;
  const place = Object.hasOwn(METROS, code) ? METROS[code] : Object.hasOwn(airports, code) ? airports[code] : undefined;
  if (place === undefined) return null;
  const [lat, lng, city, country] = place;
  return { city, country, point: { lat, lng }, accuracyRadiusKm: ACCURACY_RADIUS_KM };
}
