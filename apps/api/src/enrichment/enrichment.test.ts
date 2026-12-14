import { describe, expect, it } from 'vitest';
import type { GeoPoint, Hop } from '@voyager/contracts';
import { enrichDestination, enrichHop } from './enrichment.js';
import { GEOLITE_TEST_PATHS } from './fake-geolite.js';
import { noGeoLite, openGeoLite } from './geolite.js';
import type { IpmapAnswer } from './placement.js';

const geo = await openGeoLite(GEOLITE_TEST_PATHS);

/** London, where the test database puts 81.2.69.142. */
const LONDON: GeoPoint = { lat: 51.5142, lng: -0.0931 };

/** Ashburn, US, where a Hop 8 ms away may be in Buffalo (about 470 km). */
const ASHBURN: GeoPoint = { lat: 39.04, lng: -77.49 };

const NO_IPMAP: IpmapAnswer = { kind: 'none' };

/** The Destination the Hops below were traced to: none of them is it, unless a test says so. */
const DESTINATION = '198.51.100.99';

function respondingHop(ip: string, minMs: number): Extract<Hop, { kind: 'responding' }> {
  return {
    index: 3,
    kind: 'responding',
    enriched: false,
    ip,
    hostname: null,
    rtt: { minMs, avgMs: minMs + 1, maxMs: minMs + 2, samples: 3 },
    lossPercent: 0,
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'pending' },
  };
}

describe('enrichHop', () => {
  it('adds the network and location and places a Hop whose RTT allows its distance', () => {
    expect(enrichHop(respondingHop('89.160.20.128', 14), geo, NO_IPMAP, LONDON, DESTINATION)).toEqual({
      ...respondingHop('89.160.20.128', 14),
      enriched: true,
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('keeps the location of a Hop too far for its RTT, but does not place it', () => {
    const hop = enrichHop(respondingHop('89.160.20.128', 2), geo, NO_IPMAP, LONDON, DESTINATION);
    expect(hop.location.city).toBe('Linköping');
    expect(hop.placement).toEqual({ placed: false, reason: 'implausible' });
  });

  it('does not place a Hop located only to a country', () => {
    const hop = enrichHop(respondingHop('67.43.156.1', 2), geo, NO_IPMAP, LONDON, DESTINATION);
    expect(hop).toMatchObject({ enriched: true, network: { asn: 35908 }, location: { country: 'BT', point: null } });
    expect(hop.placement).toEqual({ placed: false, reason: 'country-only' });
  });

  it('does not place a Hop GeoLite2 knows nothing about', () => {
    const hop = enrichHop(respondingHop('1.1.1.1', 2), geo, NO_IPMAP, LONDON, DESTINATION);
    expect(hop).toMatchObject({ enriched: true, network: { asn: null, organisation: null } });
    expect(hop.placement).toEqual({ placed: false, reason: 'no-location' });
  });

  it('places a city-level Hop without the check when the Origin has no point', () => {
    expect(enrichHop(respondingHop('216.160.83.57', 1), geo, NO_IPMAP, null, DESTINATION).placement).toEqual({ placed: true, source: 'geolite2' });
  });

  it("places a Hop where RIPE IPmap puts it, keeping GeoLite2's network", () => {
    const paris = { city: 'Paris', country: 'FR', point: { lat: 48.8566, lng: 2.3522 }, accuracyRadiusKm: 12 };
    const hop = enrichHop(respondingHop('89.160.20.128', 14), geo, { kind: 'located', location: paris }, LONDON, DESTINATION);
    expect(hop).toMatchObject({
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: paris,
      placement: { placed: true, source: 'ipmap' },
    });
  });

  it("places a Hop at the city its hostname names when IPmap has no answer, keeping GeoLite2's network (#44)", () => {
    const hop = { ...respondingHop('89.160.20.128', 14), hostname: 'ams-b1-link.ip.twelve99.net' };
    expect(enrichHop(hop, geo, NO_IPMAP, LONDON, DESTINATION)).toMatchObject({
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Amsterdam', country: 'NL', point: { lat: 52.31, lng: 4.76 }, accuracyRadiusKm: 50 },
      placement: { placed: true, source: 'hostname' },
    });
  });

  it('falls through to GeoLite2 when the city its hostname names is too far for its RTT', () => {
    const hop = { ...respondingHop('89.160.20.128', 14), hostname: 'lax-b6-link.ip.twelve99.net' };
    expect(enrichHop(hop, geo, NO_IPMAP, LONDON, DESTINATION)).toMatchObject({
      location: { city: 'Linköping' },
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('does not place the Destination Hop when IPmap finds it anycast', () => {
    expect(enrichHop(respondingHop('89.160.20.128', 14), geo, { kind: 'anycast' }, LONDON, '89.160.20.128').placement).toEqual({
      placed: false,
      reason: 'anycast',
    });
  });

  it('places any other Hop IPmap calls anycast by its hostname, as if IPmap had no answer (#49)', () => {
    const hop = { ...respondingHop('66.28.4.142', 8), hostname: 'be3150.rcr71.buf03.atlas.cogentco.com' };
    expect(enrichHop(hop, geo, { kind: 'anycast' }, ASHBURN, DESTINATION)).toMatchObject({
      location: { city: 'Buffalo', country: 'US' },
      placement: { placed: true, source: 'hostname' },
    });
  });

  it('falls through to GeoLite2 for any other Hop IPmap calls anycast, with no city in its hostname (#49)', () => {
    expect(enrichHop(respondingHop('89.160.20.128', 14), geo, { kind: 'anycast' }, LONDON, DESTINATION).placement).toEqual({
      placed: true,
      source: 'geolite2',
    });
  });

  it('places no Hop without the databases', () => {
    expect(enrichHop(respondingHop('81.2.69.142', 50), noGeoLite, NO_IPMAP, LONDON, DESTINATION)).toMatchObject({
      enriched: true,
      placement: { placed: false, reason: 'no-location' },
    });
  });
});

describe('enrichDestination', () => {
  it('adds the network and location of the Destination', () => {
    const destination = {
      ip: '89.160.20.128',
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      anycast: false,
    };
    expect(enrichDestination(destination, geo, NO_IPMAP)).toEqual({
      ip: '89.160.20.128',
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
      anycast: false,
    });
  });

  it('labels an anycast Destination anycast', () => {
    const destination = {
      ip: '89.160.20.128',
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      anycast: false,
    };
    expect(enrichDestination(destination, geo, { kind: 'anycast' }).anycast).toBe(true);
  });
});
