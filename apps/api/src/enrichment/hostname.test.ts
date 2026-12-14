import { describe, expect, it } from 'vitest';
import type { GeoLocation } from '@voyager/contracts';
import { hostnameLocation, type CityCodes } from './hostname.js';

/** Where the committed OurAirports subset puts the airports named below (rounded to 0.01°). */
const BUFFALO: GeoLocation = { city: 'Buffalo', country: 'US', point: { lat: 42.94, lng: -78.73 }, accuracyRadiusKm: 50 };
const AMSTERDAM: GeoLocation = { city: 'Amsterdam', country: 'NL', point: { lat: 52.31, lng: 4.76 }, accuracyRadiusKm: 50 };
const LOS_ANGELES: GeoLocation = { city: 'Los Angeles', country: 'US', point: { lat: 33.94, lng: -118.41 }, accuracyRadiusKm: 50 };
const SAN_JOSE: GeoLocation = { city: 'San Jose', country: 'US', point: { lat: 37.36, lng: -121.93 }, accuracyRadiusKm: 50 };
const HAMBURG: GeoLocation = { city: 'Hamburg', country: 'DE', point: { lat: 53.63, lng: 9.99 }, accuracyRadiusKm: 50 };
const DALLAS: GeoLocation = { city: 'Dallas-Fort Worth', country: 'US', point: { lat: 32.9, lng: -97.04 }, accuracyRadiusKm: 50 };
const FRANKFURT: GeoLocation = { city: 'Frankfurt am Main', country: 'DE', point: { lat: 50.03, lng: 8.56 }, accuracyRadiusKm: 50 };
const COPENHAGEN: GeoLocation = { city: 'Copenhagen', country: 'DK', point: { lat: 55.62, lng: 12.66 }, accuracyRadiusKm: 50 };
const ASHBURN: GeoLocation = { city: 'Dulles', country: 'US', point: { lat: 38.94, lng: -77.46 }, accuracyRadiusKm: 50 };

/** The hand-kept metro codes: city points, not airports. */
const CHICAGO: GeoLocation = { city: 'Chicago', country: 'US', point: { lat: 41.88, lng: -87.63 }, accuracyRadiusKm: 50 };
const TORONTO: GeoLocation = { city: 'Toronto', country: 'CA', point: { lat: 43.65, lng: -79.38 }, accuracyRadiusKm: 50 };
const WASHINGTON: GeoLocation = { city: 'Washington', country: 'US', point: { lat: 38.9, lng: -77.04 }, accuracyRadiusKm: 50 };
const NEW_YORK: GeoLocation = { city: 'New York', country: 'US', point: { lat: 40.71, lng: -74.01 }, accuracyRadiusKm: 50 };
const LONDON: GeoLocation = { city: 'London', country: 'GB', point: { lat: 51.51, lng: -0.13 }, accuracyRadiusKm: 50 };
const PARIS: GeoLocation = { city: 'Paris', country: 'FR', point: { lat: 48.86, lng: 2.35 }, accuracyRadiusKm: 50 };
const STOCKHOLM: GeoLocation = { city: 'Stockholm', country: 'SE', point: { lat: 59.33, lng: 18.07 }, accuracyRadiusKm: 50 };
const MILAN: GeoLocation = { city: 'Milan', country: 'IT', point: { lat: 45.46, lng: 9.19 }, accuracyRadiusKm: 50 };

describe('hostnameLocation: the city code in a carrier Hop hostname', () => {
  it.each<[string, GeoLocation]>([
    ['chi-bb2-link.ip.twelve99.net', CHICAGO],
    ['lax-b6-link.ip.twelve99.net', LOS_ANGELES],
    ['ams-b1-link.telia.net', AMSTERDAM],
    ['be3150.rcr71.buf03.atlas.cogentco.com', BUFFALO],
    ['core1.chi1.he.net', CHICAGO],
    ['ae6.mpr1.tor3.ca.zip.zayo.com', TORONTO],
    ['ae0.cr0-chi1.ip4.gtt.net', CHICAGO],
    ['ae1.cr2-wdc12.ip4.gtt.net', WASHINGTON],
    // Hostnames are case-insensitive, and a fully qualified name may end in a dot.
    ['CHI-BB2-LINK.IP.TWELVE99.NET', CHICAGO],
    ['core1.chi1.he.net.', CHICAGO],
  ])('places %s from its code', (hostname, location) => {
    expect(hostnameLocation(hostname)).toEqual(location);
  });

  it.each<[string, GeoLocation]>([
    // Each of these four is also a distant airport's IATA code.
    ['nyk-bb1-link.ip.twelve99.net', NEW_YORK], // NYK: Kenya
    ['sjo-b21-link.ip.twelve99.net', SAN_JOSE], // SJO: Costa Rica
    ['hbg-bb1-link.ip.twelve99.net', HAMBURG], // HBG: Mississippi
    ['dls-b22-link.ip.twelve99.net', DALLAS], // DLS: Oregon
    ['ffm-bb2-link.ip.twelve99.net', FRANKFURT],
    ['ldn-b5-link.ip.twelve99.net', LONDON],
    ['prs-bb1-link.ip.twelve99.net', PARIS],
    ['kbn-bb4-link.ip.twelve99.net', COPENHAGEN],
    ['sto-b2-link.ip.twelve99.net', STOCKHOLM],
    ['mil-b2-link.telia.net', MILAN],
    ['ash-bb2-link.ip.twelve99.net', ASHBURN],
  ])("places %s from its carrier's own code, before any airport", (hostname, location) => {
    expect(hostnameLocation(hostname)).toEqual(location);
  });

  it.each([
    // Carriers left out: place names and CLLI codes, not IATA (spike 0002 §2).
    'ae-1-3502.ear2.chicago2.level3.net',
    'ae-5.r21.chcgil09.us.bb.gin.ntt.net',
    // Any other suffix, including one that only ends like an allowed one.
    'chi-bb2-link.ip.example.net',
    'chi-bb2-link.ip.nottwelve99.net',
    'core1.chi1.she.net',
    'lax.example.com',
  ])('refuses %s: not an allowed carrier suffix', (hostname) => {
    expect(hostnameLocation(hostname)).toBeNull();
  });

  it.each([
    // Only the one position the carrier puts its code in is read.
    'bb2-chi-link.ip.twelve99.net',
    'chi.ip.twelve99.net',
    'be3150.atlas.cogentco.com',
    'ccr42.atlas.cogentco.com',
    'core1.he.net',
    'chi1.core1.he.net',
    'ae6.mpr1.ca.zip.zayo.com',
    'ae0.chi1-cr0.ip4.gtt.net',
    'ae0.cr0-chicago1.ip4.gtt.net',
  ])('refuses %s: no code where its carrier puts one', (hostname) => {
    expect(hostnameLocation(hostname)).toBeNull();
  });

  it.each([
    // In place, but not an airport with an IATA code nor a metro code.
    'zzq-bb1-link.ip.twelve99.net',
    'be3150.rcr71.qqx01.atlas.cogentco.com',
  ])('refuses %s: an unknown code', (hostname) => {
    expect(hostnameLocation(hostname)).toBeNull();
  });

  it('has nothing to say about a Hop with no hostname', () => {
    expect(hostnameLocation(null)).toBeNull();
    expect(hostnameLocation('')).toBeNull();
  });

  it('takes a metro code before an airport with the same code', () => {
    const airports: CityCodes = { CHI: [10, 20, 'Elsewhere', 'ZZ'], BUF: [1, 2, 'Testville', 'GQ'] };
    expect(hostnameLocation('core1.chi1.he.net', airports)).toEqual(CHICAGO);
    expect(hostnameLocation('core1.buf1.he.net', airports)).toEqual({
      city: 'Testville',
      country: 'GQ',
      point: { lat: 1, lng: 2 },
      accuracyRadiusKm: 50,
    });
  });
});
