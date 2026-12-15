import { CountryCode } from '@voyager/contracts';
import { describe, expect, it } from 'vitest';
import { countryEdges, loadCountryEdges } from './countries.js';

/** A square country, XX, from the equator to 10° N and from 0° to 10° E. */
const SQUARE = [
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ],
];

function feature(code: string, geometry: object) {
  return { type: 'Feature', properties: { ISO_A2_EH: code, LABEL_X: 5, LABEL_Y: 5 }, geometry };
}

const code = (value: string) => CountryCode.parse(value);

const SHAPES = {
  type: 'FeatureCollection',
  features: [
    feature('XX', { type: 'Polygon', coordinates: SQUARE }),
    // Two islands, YY, at 0°–1° E and 20°–21° E along the equator.
    feature('YY', {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
        ],
        [
          [
            [20, 0],
            [21, 0],
            [21, 1],
            [20, 1],
            [20, 0],
          ],
        ],
      ],
    }),
    // Natural Earth's code for a place with no ISO code, such as N. Cyprus.
    feature('-99', { type: 'Polygon', coordinates: SQUARE }),
  ],
};

describe("countryEdges: how far a point is from a country's nearest edge", () => {
  const edges = countryEdges(SHAPES);

  it('is 0 km from a point inside the country', () => {
    expect(edges.distanceKm(code('XX'), { lat: 5, lng: 5 })).toBe(0);
  });

  it('measures to the nearest corner when that is the closest part of the edge', () => {
    // One degree along the equator on a sphere of radius 6371 km: 2π × 6371 / 360.
    expect(edges.distanceKm(code('XX'), { lat: 0, lng: -1 })).toBeCloseTo(111.19, 1);
  });

  it('measures across the great circle to the middle of an edge', () => {
    // From 5° N 1° W to the meridian: asin(cos 5° × sin 1°) × 6371 km = 110.77 km, less than
    // the 111.6 km to either corner.
    expect(edges.distanceKm(code('XX'), { lat: 5, lng: -1 })).toBeCloseTo(110.77, 1);
  });

  it('measures to the nearest of several shapes', () => {
    // From 0° 19° E: 1° to the eastern island, 18° to the western one.
    expect(edges.distanceKm(code('YY'), { lat: 0.5, lng: 19 })).toBeCloseTo(111.18, 0);
    expect(edges.distanceKm(code('YY'), { lat: 0.5, lng: 20.5 })).toBe(0);
  });

  it('knows nothing of a country with no shape', () => {
    expect(edges.distanceKm(code('SG'), { lat: 1.35, lng: 103.8 })).toBeNull();
  });
});

describe('loadCountryEdges: Natural Earth 110m countries (#45)', () => {
  it('reads the shapes the globe shades, matched on ISO_A2_EH', async () => {
    const edges = await loadCountryEdges();
    // In 110m, ISO_A2 is -99 for France: only ISO_A2_EH has its code.
    expect(edges.distanceKm(code('FR'), { lat: 48.86, lng: 2.35 })).toBe(0);
    // Berlin is about 320 km from the south coast of Sweden.
    expect(edges.distanceKm(code('SE'), { lat: 52.52, lng: 13.4 })).toBeGreaterThan(250);
    expect(edges.distanceKm(code('SE'), { lat: 52.52, lng: 13.4 })).toBeLessThan(400);
    // Too small to have a shape at this scale.
    expect(edges.distanceKm(code('SG'), { lat: 1.35, lng: 103.8 })).toBeNull();
  });
});
