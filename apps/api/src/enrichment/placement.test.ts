import { describe, expect, it } from 'vitest';
import type { GeoLocation, GeoPoint } from '@voyager/contracts';
import { place } from './placement.js';

/** One degree of longitude along the equator on a sphere of radius 6371 km: 2π × 6371 / 360. */
const KM_PER_DEGREE_AT_EQUATOR = 111.19492664455873;

const ORIGIN: GeoPoint = { lat: 0, lng: 0 };

/** A city-level location due east of the Origin, `km` away along the equator. */
function cityAt(km: number, accuracyRadiusKm: number | null): GeoLocation {
  return { city: 'Testville', country: 'GQ', point: { lat: 0, lng: km / KM_PER_DEGREE_AT_EQUATOR }, accuracyRadiusKm };
}

describe('place: the latency vs location check', () => {
  // rttMin 10 ms: a one-way 5 ms at 200 km/ms is 1000 km, plus a 50 km accuracy radius: 1050 km.
  it('places a Hop just inside the distance its RTT allows', () => {
    expect(place(cityAt(1049, 50), 10, ORIGIN)).toEqual({ placed: true });
  });

  it('rejects a Hop just outside the distance its RTT allows as implausible', () => {
    expect(place(cityAt(1051, 50), 10, ORIGIN)).toEqual({ placed: false, reason: 'implausible' });
  });

  it('adds the accuracy radius to the distance allowed', () => {
    // 1049 km is inside 1000 + 50, but outside 1000 with no radius.
    expect(place(cityAt(1049, null), 10, ORIGIN)).toEqual({ placed: false, reason: 'implausible' });
    expect(place(cityAt(999, null), 10, ORIGIN)).toEqual({ placed: true });
  });

  it('measures great-circle distance, not degrees', () => {
    // London to Linköping is about 1300 km: plausible at 14 ms (1400 km), implausible at 12 ms (1200 km).
    const linkoping: GeoLocation = { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 0 };
    const london: GeoPoint = { lat: 51.5142, lng: -0.0931 };
    expect(place(linkoping, 14, london)).toEqual({ placed: true });
    expect(place(linkoping, 12, london)).toEqual({ placed: false, reason: 'implausible' });
  });

  it('skips the check when the Origin has no point', () => {
    expect(place(cityAt(15_000, 10), 1, null)).toEqual({ placed: true });
  });
});

describe('place: the reason a Hop is not placed', () => {
  it('is no-location when GeoLite2 knows nothing about the address', () => {
    const nothing: GeoLocation = { city: null, country: null, point: null, accuracyRadiusKm: null };
    expect(place(nothing, 10, ORIGIN)).toEqual({ placed: false, reason: 'no-location' });
  });

  it('is country-only when GeoLite2 knows the country but no city', () => {
    const country: GeoLocation = { city: null, country: 'BT', point: null, accuracyRadiusKm: null };
    expect(place(country, 10, ORIGIN)).toEqual({ placed: false, reason: 'country-only' });
  });

  it('is country-only for a city without a point, since it cannot be drawn', () => {
    const noPoint: GeoLocation = { city: 'London', country: 'GB', point: null, accuracyRadiusKm: null };
    expect(place(noPoint, 10, ORIGIN)).toEqual({ placed: false, reason: 'country-only' });
  });

  it('is no-location for a point with no city and no country', () => {
    const bare: GeoLocation = { city: null, country: null, point: { lat: 1, lng: 1 }, accuracyRadiusKm: 100 };
    expect(place(bare, 10, ORIGIN)).toEqual({ placed: false, reason: 'no-location' });
  });
});
