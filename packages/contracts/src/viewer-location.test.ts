import { describe, expect, it } from 'vitest';
import { ViewerLocation, roundViewerPoint } from './viewer-location.js';

describe('roundViewerPoint: Viewer coordinates to about 10 km (FR-26)', () => {
  it('rounds latitude and longitude to 0.1°', () => {
    expect(roundViewerPoint({ lat: 53.8008, lng: -1.5491 })).toEqual({ lat: 53.8, lng: -1.5 });
  });

  it('rounds halves away from the equator and the meridian alike', () => {
    expect(roundViewerPoint({ lat: -33.86, lng: 151.21 })).toEqual({ lat: -33.9, lng: 151.2 });
    expect(roundViewerPoint({ lat: 12.25, lng: -12.25 })).toEqual({ lat: 12.3, lng: -12.3 });
  });

  it('never gives negative zero', () => {
    expect(Object.is(roundViewerPoint({ lat: -0.04, lng: -0.01 }).lat, -0)).toBe(false);
    expect(Object.is(roundViewerPoint({ lat: -0.04, lng: -0.01 }).lng, -0)).toBe(false);
  });
});

describe('ViewerLocation', () => {
  it('is a GeoLocation with where it came from', () => {
    const parsed = ViewerLocation.parse({ source: 'ip', city: null, country: 'BT', point: null, accuracyRadiusKm: null });
    expect(parsed.source).toBe('ip');
    expect(ViewerLocation.safeParse({ source: 'gps', city: null, country: null, point: null, accuracyRadiusKm: null }).success).toBe(false);
  });
});
