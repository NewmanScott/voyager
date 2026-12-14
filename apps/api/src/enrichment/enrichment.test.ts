import { describe, expect, it } from 'vitest';
import type { GeoPoint, Hop } from '@voyager/contracts';
import { enrichDestination, enrichHop } from './enrichment.js';
import { GEOLITE_TEST_PATHS } from './fake-geolite.js';
import { noGeoLite, openGeoLite } from './geolite.js';

const geo = await openGeoLite(GEOLITE_TEST_PATHS);

/** London, where the test database puts 81.2.69.142. */
const LONDON: GeoPoint = { lat: 51.5142, lng: -0.0931 };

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
    expect(enrichHop(respondingHop('89.160.20.128', 14), geo, LONDON)).toEqual({
      ...respondingHop('89.160.20.128', 14),
      enriched: true,
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
      placement: { placed: true },
    });
  });

  it('keeps the location of a Hop too far for its RTT, but does not place it', () => {
    const hop = enrichHop(respondingHop('89.160.20.128', 2), geo, LONDON);
    expect(hop.location.city).toBe('Linköping');
    expect(hop.placement).toEqual({ placed: false, reason: 'implausible' });
  });

  it('does not place a Hop located only to a country', () => {
    const hop = enrichHop(respondingHop('67.43.156.1', 2), geo, LONDON);
    expect(hop).toMatchObject({ enriched: true, network: { asn: 35908 }, location: { country: 'BT', point: null } });
    expect(hop.placement).toEqual({ placed: false, reason: 'country-only' });
  });

  it('does not place a Hop GeoLite2 knows nothing about', () => {
    const hop = enrichHop(respondingHop('1.1.1.1', 2), geo, LONDON);
    expect(hop).toMatchObject({ enriched: true, network: { asn: null, organisation: null } });
    expect(hop.placement).toEqual({ placed: false, reason: 'no-location' });
  });

  it('places a city-level Hop without the check when the Origin has no point', () => {
    expect(enrichHop(respondingHop('216.160.83.57', 1), geo, null).placement).toEqual({ placed: true });
  });

  it('places no Hop without the databases', () => {
    expect(enrichHop(respondingHop('81.2.69.142', 50), noGeoLite, LONDON)).toMatchObject({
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
    };
    expect(enrichDestination(destination, geo)).toEqual({
      ip: '89.160.20.128',
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
    });
  });
});
