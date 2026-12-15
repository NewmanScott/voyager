import { describe, expect, it } from 'vitest';
import type { Hop } from '@voyager/contracts';
import { enrichDestination, enrichHop, type TraceContext } from './enrichment.js';
import { GEOLITE_TEST_PATHS } from './fake-geolite.js';
import { loadCountryEdges } from './countries.js';
import { noGeoLite, openGeoLite } from './geolite.js';
import type { IpmapAnswer, Reference } from './placement.js';

const geo = await openGeoLite(GEOLITE_TEST_PATHS);
const countries = await loadCountryEdges();

/** London, where the test database puts 81.2.69.142. */
const LONDON: Reference = { point: { lat: 51.5142, lng: -0.0931 }, radiusKm: 0 };

/** Ashburn, US, where a Hop 8 ms away may be in Buffalo (about 470 km). */
const ASHBURN: Reference = { point: { lat: 39.04, lng: -77.49 }, radiusKm: 0 };

const NO_IPMAP: IpmapAnswer = { kind: 'none' };

/** The Destination the Hops below were traced to: none of them is it, unless a test says so. */
const DESTINATION = '198.51.100.99';

/** A Trace from London to `DESTINATION`. */
const FROM_LONDON: TraceContext = { reference: LONDON, destinationIp: DESTINATION, countries };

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
    expect(enrichHop(respondingHop('89.160.20.128', 14), geo, NO_IPMAP, FROM_LONDON)).toEqual({
      ...respondingHop('89.160.20.128', 14),
      enriched: true,
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('keeps the location of a Hop too far for its RTT, but does not place it', () => {
    const hop = enrichHop(respondingHop('89.160.20.128', 2), geo, NO_IPMAP, FROM_LONDON);
    expect(hop.location.city).toBe('Linköping');
    expect(hop.placement).toEqual({ placed: false, reason: 'implausible' });
  });

  it('does not place a Hop located only to a country', () => {
    // Bhutan's nearest edge is about 7600 km from London: 80 ms reaches 8000 km.
    const hop = enrichHop(respondingHop('67.43.156.1', 80), geo, NO_IPMAP, FROM_LONDON);
    expect(hop).toMatchObject({ enriched: true, network: { asn: 35908 }, location: { country: 'BT', point: null } });
    expect(hop.placement).toEqual({ placed: false, reason: 'country-only' });
  });

  it("calls a Hop located only to a country implausible when the country's nearest edge is too far for its RTT (#45)", () => {
    // 2 ms reaches 200 km: Bhutan is much farther from London.
    const hop = enrichHop(respondingHop('67.43.156.1', 2), geo, NO_IPMAP, FROM_LONDON);
    expect(hop).toMatchObject({ location: { country: 'BT', point: null }, placement: { placed: false, reason: 'implausible' } });
  });

  it('does not place a Hop GeoLite2 knows nothing about', () => {
    const hop = enrichHop(respondingHop('1.1.1.1', 2), geo, NO_IPMAP, FROM_LONDON);
    expect(hop).toMatchObject({ enriched: true, network: { asn: null, organisation: null } });
    expect(hop.placement).toEqual({ placed: false, reason: 'no-location' });
  });

  it('places a city-level Hop without the check when the Origin has no point', () => {
    const noOrigin: TraceContext = { reference: null, destinationIp: DESTINATION, countries };
    expect(enrichHop(respondingHop('216.160.83.57', 1), geo, NO_IPMAP, noOrigin).placement).toEqual({ placed: true, source: 'geolite2' });
  });

  it("places a Hop where RIPE IPmap puts it, keeping GeoLite2's network", () => {
    const paris = { city: 'Paris', country: 'FR', point: { lat: 48.8566, lng: 2.3522 }, accuracyRadiusKm: 12 };
    const hop = enrichHop(respondingHop('89.160.20.128', 14), geo, { kind: 'located', location: paris }, FROM_LONDON);
    expect(hop).toMatchObject({
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: paris,
      placement: { placed: true, source: 'ipmap' },
    });
  });

  it("places a Hop at the city its hostname names when IPmap has no answer, keeping GeoLite2's network (#44)", () => {
    const hop = { ...respondingHop('89.160.20.128', 14), hostname: 'ams-b1-link.ip.twelve99.net' };
    expect(enrichHop(hop, geo, NO_IPMAP, FROM_LONDON)).toMatchObject({
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Amsterdam', country: 'NL', point: { lat: 52.31, lng: 4.76 }, accuracyRadiusKm: 50 },
      placement: { placed: true, source: 'hostname' },
    });
  });

  it('falls through to GeoLite2 when the city its hostname names is too far for its RTT', () => {
    const hop = { ...respondingHop('89.160.20.128', 14), hostname: 'lax-b6-link.ip.twelve99.net' };
    expect(enrichHop(hop, geo, NO_IPMAP, FROM_LONDON)).toMatchObject({
      location: { city: 'Linköping' },
      placement: { placed: true, source: 'geolite2' },
    });
  });

  it('knows the Destination Hop by the Destination IP, and does not place it when IPmap finds it anycast (#49)', () => {
    expect(enrichHop(respondingHop('89.160.20.128', 14), geo, { kind: 'anycast' }, { reference: LONDON, destinationIp: '89.160.20.128', countries }).placement).toEqual({
      placed: false,
      reason: 'anycast',
    });
  });

  it("places a Hop IPmap calls anycast whose IP is not the Destination's, here by its hostname (#49)", () => {
    const hop = { ...respondingHop('66.28.4.142', 8), hostname: 'be3150.rcr71.buf03.atlas.cogentco.com' };
    expect(enrichHop(hop, geo, { kind: 'anycast' }, { reference: ASHBURN, destinationIp: DESTINATION, countries })).toMatchObject({
      location: { city: 'Buffalo', country: 'US' },
      placement: { placed: true, source: 'hostname' },
    });
  });

  it('places no Hop without the databases', () => {
    expect(enrichHop(respondingHop('81.2.69.142', 50), noGeoLite, NO_IPMAP, FROM_LONDON)).toMatchObject({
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
