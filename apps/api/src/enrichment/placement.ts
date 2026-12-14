import type { GeoLocation, GeoPoint, Placement } from '@voyager/contracts';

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
 * Whether a Hop at `point` could have answered from there in `rttMinMs`: a reply travels there and
 * back, so it got at most `(rttMinMs / 2) × 200 km/ms` away, give or take the accuracy radius.
 */
function isPlausible(point: GeoPoint, accuracyRadiusKm: number | null, rttMinMs: number, origin: GeoPoint): boolean {
  const maxKm = (rttMinMs / 2) * FIBRE_KM_PER_MS + (accuracyRadiusKm ?? 0);
  return distanceKm(origin, point) <= maxKm;
}

/**
 * Where a Responding Hop may be drawn (architecture.md §3.4). Placed only with a city-level point
 * that passes the latency vs location check from the Origin; the check is skipped when the Origin
 * has no point. Otherwise Unplaced, with the reason. Pure: no I/O.
 */
export function place(location: GeoLocation, rttMinMs: number, origin: GeoPoint | null): Placement {
  const { city, country, point, accuracyRadiusKm } = location;
  if (city === null || point === null) {
    return { placed: false, reason: city !== null || country !== null ? 'country-only' : 'no-location' };
  }
  if (origin !== null && !isPlausible(point, accuracyRadiusKm, rttMinMs, origin)) {
    return { placed: false, reason: 'implausible' };
  }
  return { placed: true };
}
