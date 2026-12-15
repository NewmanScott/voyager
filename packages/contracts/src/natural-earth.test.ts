import { describe, expect, it } from 'vitest';
import { naturalEarthCountries } from './natural-earth.js';

const SQUARE = [
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ],
];

function feature(properties: object, geometry: object = { type: 'Polygon', coordinates: SQUARE }) {
  return { type: 'Feature', properties, geometry };
}

describe('naturalEarthCountries: the country shapes in a Natural Earth admin-0 file (#45)', () => {
  it('gives each country its ISO_A2_EH code, the point inside it Natural Earth labels, and its shape', () => {
    const shapes = naturalEarthCountries({
      type: 'FeatureCollection',
      // In 110m, ISO_A2 is -99 for France: only ISO_A2_EH has its code.
      features: [feature({ ISO_A2: '-99', ISO_A2_EH: 'FR', LABEL_X: 2.55, LABEL_Y: 46.7, NAME: 'France' })],
    });

    expect(shapes).toEqual([
      {
        country: 'FR',
        interiorPoint: { lat: 46.7, lng: 2.55 },
        geometry: { type: 'Polygon', coordinates: SQUARE },
      },
    ]);
  });

  it('keeps a MultiPolygon country as one shape', () => {
    const geometry = { type: 'MultiPolygon', coordinates: [SQUARE, SQUARE] };
    const [shape] = naturalEarthCountries({
      features: [feature({ ISO_A2_EH: 'NO', LABEL_X: 9, LABEL_Y: 61 }, geometry)],
    });

    expect(shape?.geometry).toEqual(geometry);
  });

  it('leaves out a place with no ISO code (-99), such as N. Cyprus', () => {
    const shapes = naturalEarthCountries({
      features: [feature({ ISO_A2_EH: '-99', LABEL_X: 33.6, LABEL_Y: 35.3 })],
    });

    expect(shapes).toEqual([]);
  });

  it('rejects a file that is not Natural Earth admin-0 countries', () => {
    expect(() => naturalEarthCountries({ features: [feature({ ISO_A2_EH: 'France', LABEL_X: 2, LABEL_Y: 46 })] })).toThrow();
    expect(() => naturalEarthCountries({ features: [feature({ ISO_A2_EH: 'FR' })] })).toThrow();
    expect(() =>
      naturalEarthCountries({ features: [feature({ ISO_A2_EH: 'FR', LABEL_X: 2, LABEL_Y: 46 }, { type: 'Point', coordinates: [2, 46] })] }),
    ).toThrow();
  });
});
