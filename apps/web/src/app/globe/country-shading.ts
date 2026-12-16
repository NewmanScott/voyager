import type { CountryCode, CountryShape, GeoPoint } from '@voyager/contracts';
import type { GlobeCountry, GlobeMarker, GlobeRoute } from './globe-route';

/**
 * Where things sit on the globe once countries are shaded (#45). Pure, so `GlobeViewComponent` stays
 * a thin adapter over globe.gl and the page can tell where a popup opens without asking it.
 */

/** A country of country-only Hops, with the shape it is shaded with. */
export interface ShadedCountry {
  country: GlobeCountry;
  shape: CountryShape;
}

/** Where the Viewer last clicked each shaded country, by its id. */
export type ClickedPoints = ReadonlyMap<string, GeoPoint>;

/** The countries that are shaded: those given that have a shape at 110m. None before the shapes load. */
export function shadeCountries(countries: readonly GlobeCountry[], shapes: ReadonlyMap<CountryCode, CountryShape>): ShadedCountry[] {
  return countries.flatMap((country) => {
    const shape = shapes.get(country.country);
    return shape === undefined ? [] : [{ country, shape }];
  });
}

/** A shaded country's point: where the Viewer clicked it, or else the point inside it. */
function countryPoint({ country, shape }: ShadedCountry, clickedAt: ClickedPoints): GeoPoint {
  return clickedAt.get(country.id) ?? shape.interiorPoint;
}

/** Where the popup is attached, and the key of what it is attached to. */
export interface PopupPoint {
  key: string;
  point: GeoPoint;
}

/**
 * Where the popup is attached (FR-17): at the selected marker, or else at the shaded country of the
 * selected Hop. `null` when neither is selected: that popup is at its chip in the Hop strip (#72).
 */
export function popupPoint(markers: readonly GlobeMarker[], shaded: readonly ShadedCountry[], clickedAt: ClickedPoints): PopupPoint | null {
  const marker = markers.find((candidate) => candidate.selected);
  if (marker !== undefined) return { key: marker.id, point: { lat: marker.lat, lng: marker.lng } };
  const country = shaded.find((candidate) => candidate.country.selected);
  return country === undefined ? null : { key: country.country.id, point: countryPoint(country, clickedAt) };
}

/** Where a Hop is on the globe (FR-14): its marker, or its shaded country. `null` when it is in neither. */
export function hopPoint(
  hopIndex: number,
  markers: readonly GlobeMarker[],
  shaded: readonly ShadedCountry[],
  clickedAt: ClickedPoints,
): GeoPoint | null {
  const marker = markers.find((candidate) => candidate.hopIndex === hopIndex);
  if (marker !== undefined) return { lat: marker.lat, lng: marker.lng };
  const country = shaded.find((candidate) => candidate.country.hops.some(({ index }) => index === hopIndex));
  return country === undefined ? null : countryPoint(country, clickedAt);
}

/**
 * Whether the open popup sits on the globe (FR-17): at its marker, or at its country when that
 * country has a shape. Any other Hop has its popup at its chip in the Hop strip (FR-27, #72).
 */
export function isPopupOnGlobe(
  { markers, countries }: Pick<GlobeRoute, 'markers' | 'countries'>,
  countriesWithShapes: ReadonlySet<CountryCode>,
): boolean {
  return markers.some((marker) => marker.selected) || countries.some((country) => country.selected && countriesWithShapes.has(country.country));
}
