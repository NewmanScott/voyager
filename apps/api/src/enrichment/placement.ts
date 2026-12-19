import { CountryCode, type GeoLocation, type GeoPoint, type Placement } from '@voyager/contracts';
import type { CountryEdges } from './countries.js';

/** Light in fibre covers about 200 km per ms, roughly ⅔c (architecture.md §3.4). */
const FIBRE_KM_PER_MS = 200;
/** The mean radius of the Earth, for great-circle distances. */
const EARTH_RADIUS_KM = 6371;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The great-circle (haversine) distance between two points, in km. */
function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * How far a reply that came back in `rttMinMs` can have gone: it travels there and back, so at most
 * `(rttMinMs / 2) × 200 km/ms`.
 */
function fibreReachKm(rttMinMs: number): number {
  return (rttMinMs / 2) * FIBRE_KM_PER_MS;
}

/**
 * Whether a Hop at `point` could have answered from there in `rttMinMs`: no further than its fibre
 * reach, give or take the accuracy radius and the Reference's own radius.
 */
function isPlausible(point: GeoPoint, accuracyRadiusKm: number | null, rttMinMs: number, reference: Reference): boolean {
  const maxKm = fibreReachKm(rttMinMs) + (accuracyRadiusKm ?? 0) + reference.radiusKm;
  return distanceKm(reference.point, point) <= maxKm;
}

/**
 * What RIPE IPmap says about one address, as placement reads it (architecture.md §3.4): its latency
 * engine finds it anycast, or it has a city-level location backed by latency evidence, or nothing
 * usable. `none` also stands for an IPmap that timed out, failed or is switched off.
 */
export type IpmapAnswer = { kind: 'anycast' } | { kind: 'located'; location: GeoLocation } | { kind: 'none' };

/** Every placement source's answer for one address, in the order they are tried. */
export interface PlacementAnswers {
  ipmap: IpmapAnswer;
  /** The city of the code in the Hop's hostname, or `null` when it names none (#44). */
  hostname: GeoLocation | null;
  /** GeoLite2 City's location: always known, if only as nothing. */
  geolite: GeoLocation;
}

/** What placement needs to know about the address being placed: a Hop's, or a name server's (#94). */
export interface PlacementFacts {
  /** The Hop's minimum RTT, or the name server's reply time, for the latency vs location check. */
  rttMinMs: number;
  /**
   * Whether IPmap finding it anycast leaves it unplaced: true for the Destination Hop (the
   * Responding Hop whose IP is the Destination's) and every name server (#94); false for any other Hop (#49).
   */
  anycastUnplaced: boolean;
}

/** A Hop's or a name server's location and whether it is drawn there. */
export interface PlacedLocation {
  location: GeoLocation;
  placement: Placement;
}

type Verdict = { placed: true } | Extract<Placement, { placed: false }>;

/**
 * Whether a Hop in `country` could have answered in `rttMinMs` (#45): the country's nearest edge is
 * within its fibre reach of the Reference, give or take the Reference's radius. A country with no
 * shape at 110m, such as Singapore, is not checked.
 */
function isCountryPlausible(country: string, rttMinMs: number, reference: Reference, countries: CountryEdges): boolean {
  // A code that is not ISO 3166-1 alpha-2 has no shape either.
  const code = CountryCode.safeParse(country);
  const edgeKm = code.success ? countries.distanceKm(code.data, reference.point) : null;
  return edgeKm === null || edgeKm <= fibreReachKm(rttMinMs) + reference.radiusKm;
}

/**
 * One source's location, checked: placed only with a city-level point that passes the latency vs
 * location check from the Reference. A location with a country but no city point is country-only
 * only when its country's nearest edge passes the check, otherwise implausible (#45). Both checks
 * are skipped when the Origin has no point.
 */
function check(location: GeoLocation, rttMinMs: number, reference: Reference | null, countries: CountryEdges): Verdict {
  const { city, country, point, accuracyRadiusKm } = location;
  if (city === null || point === null) {
    if (country === null) return { placed: false, reason: city !== null ? 'country-only' : 'no-location' };
    if (reference !== null && !isCountryPlausible(country, rttMinMs, reference, countries)) {
      return { placed: false, reason: 'implausible' };
    }
    return { placed: false, reason: 'country-only' };
  }
  if (reference !== null && !isPlausible(point, accuracyRadiusKm, rttMinMs, reference)) {
    return { placed: false, reason: 'implausible' };
  }
  return { placed: true };
}

/**
 * Where a Responding Hop or a name server may be drawn (architecture.md §3.4). The Destination Hop
 * and a name server are never placed when IPmap finds them anycast (#94), while for any other Hop
 * that answer counts as no IPmap answer (#49). Otherwise each source is tried in order, RIPE IPmap, the
 * hostname's city code, then GeoLite2, and the first location that passes the check is used. If
 * none does, the Hop keeps GeoLite2's location and is Unplaced with GeoLite2's reason. Each is
 * checked from the Trace's Reference (`referenceFor`), or not at all when the Origin has no point; a
 * country-only location by the nearest edge of its country in `countries` (#45). Pure: no I/O.
 */
export function place(
  { ipmap, hostname, geolite }: PlacementAnswers,
  { rttMinMs, anycastUnplaced }: PlacementFacts,
  reference: Reference | null,
  countries: CountryEdges,
): PlacedLocation {
  if (ipmap.kind === 'anycast' && anycastUnplaced) return { location: geolite, placement: { placed: false, reason: 'anycast' } };
  if (ipmap.kind === 'located' && check(ipmap.location, rttMinMs, reference, countries).placed) {
    return { location: ipmap.location, placement: { placed: true, source: 'ipmap' } };
  }
  if (hostname !== null && check(hostname, rttMinMs, reference, countries).placed) {
    return { location: hostname, placement: { placed: true, source: 'hostname' } };
  }
  const verdict = check(geolite, rttMinMs, reference, countries);
  return { location: geolite, placement: verdict.placed ? { placed: true, source: 'geolite2' } : verdict };
}

/** A Hop RIPE IPmap locates with latency evidence: the most trusted location there is for a Hop. */
export interface IpmapEvidence {
  location: GeoLocation;
  rttMinMs: number;
}

/**
 * The point every Hop is checked from, and how far it may be from where the Probe really is: 0 km
 * for the Origin's stated point; for a doubtful Origin, a Hop's location and the distance light in
 * fibre covers in half its RTT, plus its accuracy radius.
 */
export interface Reference {
  point: GeoPoint;
  radiusKm: number;
}

/** The Reference for a Trace, and whether the Origin's stated point was doubted (`city` is the Reference Hop's). */
export type CheckedOrigin = Reference & ({ doubtful: false } | { doubtful: true; city: string | null });

/** IPmap evidence whose location has a point to check from. */
function hasPoint(evidence: IpmapEvidence): evidence is IpmapEvidence & { location: GeoLocation & { point: GeoPoint } } {
  return evidence.location.point !== null;
}

/** At least this many Hops IPmap locates are needed before the Origin can be doubted (#54). */
const MIN_EVIDENCE = 2;

/**
 * Checks the Origin's stated point against the Route (architecture.md §3.4, #54). It is doubtful
 * when at least two Hops IPmap locates exist and more than half of them fail the plausibility check
 * from it. The Reference is then the location of the one with the lowest minimum RTT: by the
 * triangle inequality the Probe is within half that RTT in fibre, plus its accuracy radius, of it.
 * Otherwise the stated point is the Reference, with no radius. Pure: no I/O.
 */
export function referenceFor(stated: GeoPoint, evidence: readonly IpmapEvidence[]): CheckedOrigin {
  const trusted: CheckedOrigin = { doubtful: false, point: stated, radiusKm: 0 };
  const located = evidence.filter(hasPoint);
  if (located.length < MIN_EVIDENCE) return trusted;
  const implausible = located.filter(({ location, rttMinMs }) => !isPlausible(location.point, location.accuracyRadiusKm, rttMinMs, trusted));
  if (implausible.length * 2 <= located.length) return trusted;
  const [closest] = [...located].sort((a, b) => a.rttMinMs - b.rttMinMs);
  if (closest === undefined) return trusted;
  const { point, accuracyRadiusKm, city } = closest.location;
  return { doubtful: true, point, radiusKm: (accuracyRadiusKm ?? 0) + fibreReachKm(closest.rttMinMs), city };
}
