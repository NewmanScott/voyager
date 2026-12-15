import { z } from 'zod';
import { CountryCode, GeoPoint } from './trace.js';

/**
 * The country shapes the globe shades and the API's edge check measures (#45): Natural Earth 1:110m
 * admin-0 countries, v5.1.2 (`apps/web/public/geo/README.md`). Defined once here, so the API and the
 * web read the file the same way.
 */

/** A GeoJSON position, [lng, lat], perhaps with more numbers after. */
const Position = z.tuple([z.number(), z.number()]).rest(z.number());
/** A closed ring of positions. */
const Ring = z.array(Position);

/** A country's GeoJSON geometry: a Polygon (outer ring, then holes) or a MultiPolygon. */
export const CountryGeometry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Polygon'), coordinates: z.array(Ring) }),
  z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(Ring)) }),
]);
export type CountryGeometry = z.infer<typeof CountryGeometry>;

/** Natural Earth's code for a place with no ISO code of its own, such as N. Cyprus: never a Hop's country. */
const NO_ISO_CODE = '-99';

/**
 * The parts of the file Voyager reads. It is data from outside: parsed, not trusted. Matched on
 * `ISO_A2_EH`, not `ISO_A2`: in 110m, `ISO_A2` is `-99` for France and Norway.
 */
const NaturalEarthCountriesFile = z.object({
  features: z.array(
    z.object({
      properties: z.object({
        ISO_A2_EH: z.union([z.literal(NO_ISO_CODE), CountryCode]),
        LABEL_X: z.number(),
        LABEL_Y: z.number(),
      }),
      geometry: CountryGeometry,
    }),
  ),
});

/** A country's shape at 110m. */
export interface CountryShape {
  country: CountryCode;
  /** A point always inside the country: where Natural Earth puts its label. Nothing is drawn there. */
  interiorPoint: GeoPoint;
  geometry: CountryGeometry;
}

/** The country shapes in a Natural Earth admin-0 GeoJSON file, leaving out places with no ISO code. Pure. */
export function naturalEarthCountries(geojson: unknown): CountryShape[] {
  return NaturalEarthCountriesFile.parse(geojson).features.flatMap(({ properties, geometry }) => {
    const country = properties.ISO_A2_EH;
    if (country === NO_ISO_CODE) return [];
    return [{ country, interiorPoint: { lat: properties.LABEL_Y, lng: properties.LABEL_X }, geometry }];
  });
}
