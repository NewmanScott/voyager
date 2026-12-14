import { describe, expect, it } from 'vitest';
import { GEOLITE_TEST_PATHS } from './fake-geolite.js';
import { GeoLiteUnavailable, noGeoLite, openGeoLite } from './geolite.js';

const geo = await openGeoLite(GEOLITE_TEST_PATHS);

const NO_NETWORK = { asn: null, organisation: null };
const NO_LOCATION = { city: null, country: null, point: null, accuracyRadiusKm: null };

describe('openGeoLite: looking an address up in GeoLite2 City and ASN', () => {
  it('finds the city, country, point and accuracy radius, with the ASN and network owner', () => {
    expect(geo.locate('89.160.20.128')).toEqual({
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4167, lng: 15.6167 }, accuracyRadiusKm: 76 },
    });
  });

  it('finds a location with no ASN', () => {
    expect(geo.locate('81.2.69.142')).toEqual({
      network: NO_NETWORK,
      location: { city: 'London', country: 'GB', point: { lat: 51.5142, lng: -0.0931 }, accuracyRadiusKm: 10 },
    });
  });

  it('keeps only the country of a country-level answer: its point is the country, not the address', () => {
    expect(geo.locate('67.43.156.1')).toEqual({
      network: { asn: 35908, organisation: null },
      location: { city: null, country: 'BT', point: null, accuracyRadiusKm: null },
    });
  });

  it('knows nothing about an address in neither database', () => {
    expect(geo.locate('1.1.1.1')).toEqual({ network: NO_NETWORK, location: NO_LOCATION });
  });

  it('knows nothing about something that is not an IP address', () => {
    expect(geo.locate('not-an-ip')).toEqual({ network: NO_NETWORK, location: NO_LOCATION });
  });

  it('refuses to open when a database file is missing', async () => {
    await expect(openGeoLite({ ...GEOLITE_TEST_PATHS, asnPath: '/no/such/GeoLite2-ASN.mmdb' })).rejects.toThrow(GeoLiteUnavailable);
    await expect(openGeoLite({ ...GEOLITE_TEST_PATHS, cityPath: '/no/such/GeoLite2-City.mmdb' })).rejects.toThrow(GeoLiteUnavailable);
  });
});

describe('noGeoLite', () => {
  it('knows nothing about any address', () => {
    expect(noGeoLite.locate('81.2.69.142')).toEqual({ network: NO_NETWORK, location: NO_LOCATION });
  });
});
