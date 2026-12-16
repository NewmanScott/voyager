import { CountryCode, type CountryShape } from '@voyager/contracts';
import { hopPoint, isPopupOnGlobe, popupPoint, shadeCountries } from './country-shading';
import type { GlobeCountry, GlobeMarker } from './globe-route';

const SE = CountryCode.parse('SE');
const SG = CountryCode.parse('SG');

/** Sweden's shape at 110m. Singapore has none at that scale. */
const SWEDEN: CountryShape = {
  country: SE,
  interiorPoint: { lat: 65.85, lng: 19.01 },
  geometry: { type: 'Polygon', coordinates: [] },
};
const SHAPES = new Map([[SE, SWEDEN]]);

const IN_SWEDEN: GlobeCountry = {
  id: 'country-SE',
  country: SE,
  hops: [
    { index: 5, label: 'Hop 5: 192.0.2.5' },
    { index: 6, label: 'Hop 6: 192.0.2.6' },
  ],
  label: 'Hop 5–6: somewhere in Sweden (country only)',
  faint: false,
  highlighted: false,
  selected: false,
};
const IN_SINGAPORE: GlobeCountry = { ...IN_SWEDEN, id: 'country-SG', country: SG, hops: [{ index: 8, label: 'Hop 8: 192.0.2.8' }] };

const HOP: GlobeMarker = {
  id: 'hop-4',
  kind: 'hop',
  hopIndex: 4,
  lat: 51.5,
  lng: -0.1,
  colour: 'hsl(28 100% 50%)',
  faint: false,
  label: 'Hop 4: London, GB (approximate)',
  highlighted: false,
  selected: false,
};

const NOWHERE_CLICKED = new Map<string, { lat: number; lng: number }>();

describe('shadeCountries: the countries of country-only Hops that have a shape (#45)', () => {
  it('pairs each country with its shape, and leaves out one with no shape at 110m', () => {
    expect(shadeCountries([IN_SWEDEN, IN_SINGAPORE], SHAPES)).toEqual([{ country: IN_SWEDEN, shape: SWEDEN }]);
  });

  it('shades nothing before the shapes are loaded', () => {
    expect(shadeCountries([IN_SWEDEN], new Map())).toEqual([]);
  });
});

describe('popupPoint: where the open popup is attached on the globe (FR-17)', () => {
  const shaded = shadeCountries([IN_SWEDEN], SHAPES);

  it('is at the selected marker', () => {
    expect(popupPoint([{ ...HOP, selected: true }], shaded, NOWHERE_CLICKED)).toEqual({ key: 'hop-4', point: { lat: 51.5, lng: -0.1 } });
  });

  it("is where the selected Hop's country was clicked", () => {
    const selected = shadeCountries([{ ...IN_SWEDEN, selected: true }], SHAPES);
    const clickedAt = new Map([['country-SE', { lat: 60, lng: 15 }]]);
    expect(popupPoint([HOP], selected, clickedAt)).toEqual({ key: 'country-SE', point: { lat: 60, lng: 15 } });
  });

  it("is at the point inside the selected Hop's country when it was not clicked there", () => {
    const selected = shadeCountries([{ ...IN_SWEDEN, selected: true }], SHAPES);
    expect(popupPoint([HOP], selected, NOWHERE_CLICKED)).toEqual({ key: 'country-SE', point: { lat: 65.85, lng: 19.01 } });
  });

  it('is nowhere when no marker or shaded country is selected', () => {
    expect(popupPoint([HOP], shaded, NOWHERE_CLICKED)).toBeNull();
  });
});

describe('hopPoint: where the camera turns for a Hop (FR-14)', () => {
  const shaded = shadeCountries([IN_SWEDEN], SHAPES);

  it("is at the Hop's marker", () => {
    expect(hopPoint(4, [HOP], shaded, NOWHERE_CLICKED)).toEqual({ lat: 51.5, lng: -0.1 });
  });

  it("is where the Hop's country was clicked, or else at the point inside it", () => {
    expect(hopPoint(6, [HOP], shaded, new Map([['country-SE', { lat: 60, lng: 15 }]]))).toEqual({ lat: 60, lng: 15 });
    expect(hopPoint(6, [HOP], shaded, NOWHERE_CLICKED)).toEqual({ lat: 65.85, lng: 19.01 });
  });

  it('is nowhere for a Hop with no marker and no shaded country', () => {
    expect(hopPoint(8, [HOP], shaded, NOWHERE_CLICKED)).toBeNull();
  });
});

describe('isPopupOnGlobe: whether the open popup sits on the globe rather than at its chip in the Hop strip (FR-17, #45)', () => {
  const route = { markers: [HOP], countries: [IN_SWEDEN, IN_SINGAPORE] };
  const withShapes = new Set([SE]);

  it('is on the globe for a selected marker', () => {
    expect(isPopupOnGlobe({ ...route, markers: [{ ...HOP, selected: true }] }, withShapes)).toBe(true);
  });

  it('is on the globe for a Hop in a selected country that has a shape', () => {
    expect(isPopupOnGlobe({ ...route, countries: [{ ...IN_SWEDEN, selected: true }] }, withShapes)).toBe(true);
  });

  it('is at its chip in the Hop strip for a Hop in a country with no shape, or before the shapes are loaded', () => {
    expect(isPopupOnGlobe({ ...route, countries: [{ ...IN_SINGAPORE, selected: true }] }, withShapes)).toBe(false);
    expect(isPopupOnGlobe({ ...route, countries: [{ ...IN_SWEDEN, selected: true }] }, new Set())).toBe(false);
  });

  it('is at its chip in the Hop strip when nothing on the globe is selected', () => {
    expect(isPopupOnGlobe(route, withShapes)).toBe(false);
  });
});
