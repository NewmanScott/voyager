import { describe, expect, it } from 'vitest';
import type { GeoLocation, GeoPoint } from '@voyager/contracts';
import { noCountryEdges, type CountryEdges } from './countries.js';
import { placeHop, referenceFor, type HopFacts, type IpmapAnswer, type Reference } from './placement.js';

/** One degree of longitude along the equator on a sphere of radius 6371 km: 2π × 6371 / 360. */
const KM_PER_DEGREE_AT_EQUATOR = 111.19492664455873;

const ORIGIN_POINT: GeoPoint = { lat: 0, lng: 0 };

/** A stated Origin's point, trusted: checked with no radius of its own. */
const ORIGIN: Reference = { point: ORIGIN_POINT, radiusKm: 0 };

/** IPmap knows nothing about the address, so only GeoLite2's location is checked. */
const NO_IPMAP: IpmapAnswer = { kind: 'none' };

/** A Hop that is not the Destination Hop, with this minimum RTT. */
function anyHop(rttMinMs: number): HopFacts {
  return { rttMinMs, isDestinationHop: false };
}

/** The Destination Hop: the Responding Hop whose IP is the Destination's. */
function destinationHop(rttMinMs: number): HopFacts {
  return { rttMinMs, isDestinationHop: true };
}

function geoliteOnly(location: GeoLocation, rttMinMs: number, origin: Reference | null) {
  return placeHop({ ipmap: NO_IPMAP, hostname: null, geolite: location }, anyHop(rttMinMs), origin, noCountryEdges).placement;
}

/** A city-level location due east of the Origin, `km` away along the equator. */
function cityAt(km: number, accuracyRadiusKm: number | null): GeoLocation {
  return { city: 'Testville', country: 'GQ', point: { lat: 0, lng: km / KM_PER_DEGREE_AT_EQUATOR }, accuracyRadiusKm };
}

describe('placeHop: the latency vs location check', () => {
  // rttMin 10 ms: a one-way 5 ms at 200 km/ms is 1000 km, plus a 50 km accuracy radius: 1050 km.
  it('places a Hop just inside the distance its RTT allows', () => {
    expect(geoliteOnly(cityAt(1049, 50), 10, ORIGIN)).toEqual({ placed: true, source: 'geolite2' });
  });

  it('rejects a Hop just outside the distance its RTT allows as implausible', () => {
    expect(geoliteOnly(cityAt(1051, 50), 10, ORIGIN)).toEqual({ placed: false, reason: 'implausible' });
  });

  it('adds the accuracy radius to the distance allowed', () => {
    // 1049 km is inside 1000 + 50, but outside 1000 with no radius.
    expect(geoliteOnly(cityAt(1049, null), 10, ORIGIN)).toEqual({ placed: false, reason: 'implausible' });
    expect(geoliteOnly(cityAt(999, null), 10, ORIGIN)).toEqual({ placed: true, source: 'geolite2' });
  });

  it('measures great-circle distance, not degrees', () => {
    // London to Linköping is about 1300 km: plausible at 14 ms (1400 km), implausible at 12 ms (1200 km).
    const linkoping: GeoLocation = { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 0 };
    const london: Reference = { point: { lat: 51.5142, lng: -0.0931 }, radiusKm: 0 };
    expect(geoliteOnly(linkoping, 14, london)).toEqual({ placed: true, source: 'geolite2' });
    expect(geoliteOnly(linkoping, 12, london)).toEqual({ placed: false, reason: 'implausible' });
  });

  it("adds a doubtful Origin's Reference radius to the distance allowed", () => {
    // 1000 km from 10 ms, plus a Reference radius of 50 km: 1050 km.
    const doubtful: Reference = { point: ORIGIN_POINT, radiusKm: 50 };
    expect(geoliteOnly(cityAt(1049, null), 10, doubtful)).toEqual({ placed: true, source: 'geolite2' });
    expect(geoliteOnly(cityAt(1051, null), 10, doubtful)).toEqual({ placed: false, reason: 'implausible' });
  });

  it('skips the check when the Origin has no point', () => {
    expect(geoliteOnly(cityAt(15_000, 10), 1, null)).toEqual({ placed: true, source: 'geolite2' });
  });
});

describe('placeHop: the reason a Hop is not placed', () => {
  it('is no-location when GeoLite2 knows nothing about the address', () => {
    const nothing: GeoLocation = { city: null, country: null, point: null, accuracyRadiusKm: null };
    expect(geoliteOnly(nothing, 10, ORIGIN)).toEqual({ placed: false, reason: 'no-location' });
  });

  it('is country-only when GeoLite2 knows the country but no city', () => {
    const country: GeoLocation = { city: null, country: 'BT', point: null, accuracyRadiusKm: null };
    expect(geoliteOnly(country, 10, ORIGIN)).toEqual({ placed: false, reason: 'country-only' });
  });

  it('is country-only for a city without a point, since it cannot be drawn', () => {
    const noPoint: GeoLocation = { city: 'London', country: 'GB', point: null, accuracyRadiusKm: null };
    expect(geoliteOnly(noPoint, 10, ORIGIN)).toEqual({ placed: false, reason: 'country-only' });
  });

  it('is no-location for a point with no city and no country', () => {
    const bare: GeoLocation = { city: null, country: null, point: { lat: 1, lng: 1 }, accuracyRadiusKm: 100 };
    expect(geoliteOnly(bare, 10, ORIGIN)).toEqual({ placed: false, reason: 'no-location' });
  });
});

/** Country shapes where GQ's nearest edge is `km` from wherever it is measured from, and no other country has a shape. */
function gqEdgeAt(km: number): CountryEdges {
  return { distanceKm: (country) => (country === 'GQ' ? km : null) };
}

describe("placeHop: the edge check of a country-only location (#45)", () => {
  const COUNTRY_ONLY: GeoLocation = { city: null, country: 'GQ', point: null, accuracyRadiusKm: null };
  const place = (location: GeoLocation, rttMinMs: number, reference: Reference | null, countries: CountryEdges) =>
    placeHop({ ipmap: NO_IPMAP, hostname: null, geolite: location }, anyHop(rttMinMs), reference, countries).placement;

  // rttMin 10 ms: a one-way 5 ms at 200 km/ms is 1000 km.
  it("keeps a Hop country-only when the country's nearest edge is just within its RTT's reach", () => {
    expect(place(COUNTRY_ONLY, 10, ORIGIN, gqEdgeAt(999))).toEqual({ placed: false, reason: 'country-only' });
  });

  it("calls a Hop implausible when the country's nearest edge is just beyond its RTT's reach", () => {
    expect(place(COUNTRY_ONLY, 10, ORIGIN, gqEdgeAt(1001))).toEqual({ placed: false, reason: 'implausible' });
  });

  it('checks a city with no point by its country', () => {
    const noPoint: GeoLocation = { ...COUNTRY_ONLY, city: 'Malabo' };
    expect(place(noPoint, 10, ORIGIN, gqEdgeAt(1001))).toEqual({ placed: false, reason: 'implausible' });
  });

  it("adds a doubtful Origin's Reference radius to the reach", () => {
    const doubtful: Reference = { point: ORIGIN_POINT, radiusKm: 50 };
    expect(place(COUNTRY_ONLY, 10, doubtful, gqEdgeAt(1049))).toEqual({ placed: false, reason: 'country-only' });
    expect(place(COUNTRY_ONLY, 10, doubtful, gqEdgeAt(1051))).toEqual({ placed: false, reason: 'implausible' });
  });

  it('skips the check for a country with no shape, such as Singapore at 110m', () => {
    expect(place(COUNTRY_ONLY, 1, ORIGIN, noCountryEdges)).toEqual({ placed: false, reason: 'country-only' });
  });

  it('skips the check for a country code that is not ISO 3166-1 alpha-2, which has no shape', () => {
    const everywhereFar: CountryEdges = { distanceKm: () => 15_000 };
    expect(place({ ...COUNTRY_ONLY, country: 'gq' }, 1, ORIGIN, everywhereFar)).toEqual({ placed: false, reason: 'country-only' });
  });

  it('skips the check when the Origin has no point', () => {
    expect(place(COUNTRY_ONLY, 1, null, gqEdgeAt(15_000))).toEqual({ placed: false, reason: 'country-only' });
  });
});

describe('placeHop: anycast, then RIPE IPmap, then the hostname, then GeoLite2 (architecture.md §3.4)', () => {
  /** 500 km east of the Origin: GeoLite2's answer. */
  const GEOLITE = cityAt(500, 50);
  /** 300 km east of the Origin, with IPmap's latency radius of 10 km. */
  const IPMAP_CITY: GeoLocation = { ...cityAt(300, 10), city: 'Ipmapville' };

  it('places a Hop where IPmap puts it, when the RTT allows it, and keeps that location', () => {
    // 10 ms allows 1000 km: both sources are plausible, and IPmap comes first.
    expect(placeHop({ ipmap: { kind: 'located', location: IPMAP_CITY }, hostname: null, geolite: GEOLITE }, anyHop(10), ORIGIN, noCountryEdges)).toEqual({
      location: IPMAP_CITY,
      placement: { placed: true, source: 'ipmap' },
    });
  });

  it("falls through to GeoLite2 when IPmap's location is implausible", () => {
    // 4 ms allows 400 km + the radius: IPmap 2000 km away is not credible, GeoLite2 at 300 km is.
    const farIpmap: GeoLocation = { ...cityAt(2000, 10), city: 'Faraway' };
    const nearGeolite = cityAt(300, 50);
    expect(placeHop({ ipmap: { kind: 'located', location: farIpmap }, hostname: null, geolite: nearGeolite }, anyHop(4), ORIGIN, noCountryEdges)).toEqual({
      location: nearGeolite,
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it("gives GeoLite2's reason when neither source is credible", () => {
    const farIpmap: GeoLocation = { ...cityAt(2000, 10), city: 'Faraway' };
    const countryOnly: GeoLocation = { city: null, country: 'GQ', point: null, accuracyRadiusKm: null };
    expect(placeHop({ ipmap: { kind: 'located', location: farIpmap }, hostname: null, geolite: countryOnly }, anyHop(4), ORIGIN, noCountryEdges)).toEqual({
      location: countryOnly,
      placement: { placed: false, reason: 'country-only' },
    });
  });

  it('uses GeoLite2 when IPmap has no answer: empty, timed out, failed or switched off', () => {
    expect(placeHop({ ipmap: { kind: 'none' }, hostname: null, geolite: GEOLITE }, anyHop(10), ORIGIN, noCountryEdges)).toEqual({
      location: GEOLITE,
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('never places an anycast Destination Hop, even where GeoLite2 has a credible city', () => {
    expect(placeHop({ ipmap: { kind: 'anycast' }, hostname: null, geolite: GEOLITE }, destinationHop(10), ORIGIN, noCountryEdges)).toEqual({
      location: GEOLITE,
      placement: { placed: false, reason: 'anycast' },
    });
  });

  it("places an IPmap location without the check when the Origin has no point", () => {
    expect(placeHop({ ipmap: { kind: 'located', location: IPMAP_CITY }, hostname: null, geolite: GEOLITE }, anyHop(1), null, noCountryEdges).placement).toEqual({
      placed: true,
      source: 'ipmap',
    });
  });
});

describe('placeHop: the hostname after RIPE IPmap, before GeoLite2 (#44)', () => {
  /** 500 km east of the Origin: GeoLite2's answer. */
  const GEOLITE = cityAt(500, 50);
  /** 200 km east of the Origin, with a hostname code's 50 km radius. */
  const HOSTNAME_CITY: GeoLocation = { ...cityAt(200, 50), city: 'Hostnameville' };
  const IPMAP_CITY: GeoLocation = { ...cityAt(300, 10), city: 'Ipmapville' };
  /** 2000 km east of the Origin: too far for 4 ms (400 km plus the radius). */
  const FARAWAY: GeoLocation = { ...cityAt(2000, 10), city: 'Faraway' };

  it("places a Hop at its hostname's city when IPmap has no answer, and keeps that location", () => {
    expect(placeHop({ ipmap: NO_IPMAP, hostname: HOSTNAME_CITY, geolite: GEOLITE }, anyHop(10), ORIGIN, noCountryEdges)).toEqual({
      location: HOSTNAME_CITY,
      placement: { placed: true, source: 'hostname' },
    });
  });

  it('prefers a credible IPmap location to the hostname', () => {
    expect(
      placeHop({ ipmap: { kind: 'located', location: IPMAP_CITY }, hostname: HOSTNAME_CITY, geolite: GEOLITE }, anyHop(10), ORIGIN, noCountryEdges),
    ).toEqual({ location: IPMAP_CITY, placement: { placed: true, source: 'ipmap' } });
  });

  it("uses the hostname when IPmap's location is implausible", () => {
    expect(
      placeHop({ ipmap: { kind: 'located', location: FARAWAY }, hostname: HOSTNAME_CITY, geolite: GEOLITE }, anyHop(4), ORIGIN, noCountryEdges).placement,
    ).toEqual({ placed: true, source: 'hostname' });
  });

  it("falls through to GeoLite2 when the hostname's city is implausible", () => {
    const nearGeolite = cityAt(300, 50);
    expect(placeHop({ ipmap: NO_IPMAP, hostname: FARAWAY, geolite: nearGeolite }, anyHop(4), ORIGIN, noCountryEdges)).toEqual({
      location: nearGeolite,
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('never places an anycast Destination Hop, even where its hostname names a city', () => {
    expect(placeHop({ ipmap: { kind: 'anycast' }, hostname: HOSTNAME_CITY, geolite: GEOLITE }, destinationHop(10), ORIGIN, noCountryEdges).placement).toEqual({
      placed: false,
      reason: 'anycast',
    });
  });
});

describe('placeHop: only the Destination can be anycast (#49)', () => {
  /** 500 km east of the Origin: GeoLite2's answer. */
  const GEOLITE = cityAt(500, 50);
  /** 200 km east of the Origin, with a hostname code's 50 km radius. */
  const HOSTNAME_CITY: GeoLocation = { ...cityAt(200, 50), city: 'Hostnameville' };

  it('places any other Hop IPmap calls anycast at its hostname, as if IPmap had no answer', () => {
    expect(placeHop({ ipmap: { kind: 'anycast' }, hostname: HOSTNAME_CITY, geolite: GEOLITE }, anyHop(10), ORIGIN, noCountryEdges)).toEqual({
      location: HOSTNAME_CITY,
      placement: { placed: true, source: 'hostname' },
    });
  });

  it('falls through to GeoLite2 for any other Hop IPmap calls anycast, with no city in its hostname', () => {
    expect(placeHop({ ipmap: { kind: 'anycast' }, hostname: null, geolite: GEOLITE }, anyHop(10), ORIGIN, noCountryEdges)).toEqual({
      location: GEOLITE,
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('still checks the location of any other Hop IPmap calls anycast', () => {
    // 4 ms allows 400 km + the 50 km radius: GeoLite2 at 500 km is not credible.
    expect(placeHop({ ipmap: { kind: 'anycast' }, hostname: null, geolite: GEOLITE }, anyHop(4), ORIGIN, noCountryEdges).placement).toEqual({
      placed: false,
      reason: 'implausible',
    });
  });

  it('places the Destination Hop like any other when IPmap does not find it anycast', () => {
    expect(placeHop({ ipmap: { kind: 'none' }, hostname: HOSTNAME_CITY, geolite: GEOLITE }, destinationHop(10), ORIGIN, noCountryEdges).placement).toEqual({
      placed: true,
      source: 'hostname',
    });
  });
});

describe("referenceFor: checking the Origin's stated point against the Route (#54)", () => {
  /** 300 km from the Origin: plausible at 4 ms (400 km plus the 10 km radius). */
  const NEAR: GeoLocation = { ...cityAt(300, 10), city: 'Nearville' };
  /** 2000 km from the Origin: implausible at 4 ms. */
  const FAR: GeoLocation = { ...cityAt(2000, 10), city: 'Faraway' };
  const FARTHER: GeoLocation = { ...cityAt(2100, 20), city: 'Fartherton' };

  it.each([
    ['no Hop IPmap locates', []],
    ['only one Hop IPmap locates, even an implausible one', [{ location: FAR, rttMinMs: 4 }]],
    ['exactly half of them are implausible', [{ location: FAR, rttMinMs: 4 }, { location: NEAR, rttMinMs: 4 }]],
    [
      'fewer than half of them are implausible',
      [{ location: FAR, rttMinMs: 4 }, { location: NEAR, rttMinMs: 4 }, { location: NEAR, rttMinMs: 5 }],
    ],
    ['every Hop IPmap locates is plausible', [{ location: NEAR, rttMinMs: 4 }, { location: NEAR, rttMinMs: 5 }]],
  ])('trusts the stated point when %s', (_, evidence) => {
    expect(referenceFor(ORIGIN_POINT, evidence)).toEqual({ doubtful: false, point: ORIGIN_POINT, radiusKm: 0 });
  });

  it("doubts the Origin when more than half of the Hops IPmap locates are implausible, and checks from the lowest-RTT one's location instead", () => {
    // Fartherton at 4 ms is the closest in time: 20 km radius + 4 ms / 2 × 200 km/ms = 420 km.
    const evidence = [
      { location: FAR, rttMinMs: 6 },
      { location: NEAR, rttMinMs: 5 },
      { location: FARTHER, rttMinMs: 4 },
    ];
    expect(referenceFor(ORIGIN_POINT, evidence)).toEqual({ doubtful: true, point: FARTHER.point, radiusKm: 420, city: 'Fartherton' });
  });

  it('doubts the Origin when both of two Hops IPmap locates are implausible', () => {
    // Faraway at 4 ms: 10 km radius + 400 km.
    const evidence = [
      { location: FARTHER, rttMinMs: 5 },
      { location: FAR, rttMinMs: 4 },
    ];
    expect(referenceFor(ORIGIN_POINT, evidence)).toEqual({ doubtful: true, point: FAR.point, radiusKm: 410, city: 'Faraway' });
  });

  it('counts a location without an accuracy radius as exact', () => {
    const exact: GeoLocation = { ...FAR, accuracyRadiusKm: null };
    const evidence = [
      { location: exact, rttMinMs: 3 },
      { location: FARTHER, rttMinMs: 4 },
    ];
    expect(referenceFor(ORIGIN_POINT, evidence)).toMatchObject({ doubtful: true, radiusKm: 300 });
  });
});
