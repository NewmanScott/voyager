import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { GeoPoint } from '@voyager/contracts';

/**
 * The country shapes the globe shades (#45): Natural Earth 1:110m admin-0 countries, v5.1.2. One
 * copy in the repo, in the web app's public files, which the API image ships too. The same URL from
 * `src/` and `dist/`.
 */
const COUNTRIES_URL = new URL('../../../web/public/geo/ne_110m_admin_0_countries.geojson', import.meta.url);

/** How far a point is from each country, for the edge check (architecture.md §3.4). */
export interface CountryEdges {
  /**
   * The great-circle distance in km from `from` to the nearest edge of `country` (ISO 3166-1
   * alpha-2), 0 when `from` is inside it. `null` when the country has no shape at this scale.
   */
  distanceKm(country: string, from: GeoPoint): number | null;
}

/** Knows no shapes, so the edge check is never made. */
export const noCountryEdges: CountryEdges = { distanceKm: () => null };

const Position = z.tuple([z.number(), z.number()]).rest(z.number());
const Ring = z.array(Position);
const Geometry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Polygon'), coordinates: z.array(Ring) }),
  z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(Ring)) }),
]);
/** The parts of the file Voyager reads. It is data from outside: parsed, not trusted. */
const CountriesFile = z.object({
  features: z.array(z.object({ properties: z.object({ ISO_A2_EH: z.string() }), geometry: Geometry })),
});

/** Natural Earth's code for a place with no ISO code of its own, such as N. Cyprus. */
const NO_ISO_CODE = '-99';
const EARTH_RADIUS_KM = 6371;

/** A point on the unit sphere. */
type Vector = readonly [number, number, number];
/** A polygon as rings of [lng, lat], the outer ring first, then any holes. */
type Polygon = readonly (readonly (readonly number[])[])[];

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function vectorOf(lng: number, lat: number): Vector {
  const [φ, λ] = [radians(lat), radians(lng)];
  return [Math.cos(φ) * Math.cos(λ), Math.cos(φ) * Math.sin(λ), Math.sin(φ)];
}

function dot(a: Vector, b: Vector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The angle between two points on the unit sphere, in radians. */
function angle(a: Vector, b: Vector): number {
  return Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));
}

/**
 * The angle from `p` to the great-circle segment from `a` to `b`: across to the circle when the foot
 * of the perpendicular falls between them, otherwise to the nearer end.
 */
function angleToSegment(p: Vector, a: Vector, b: Vector): number {
  const toEnd = Math.min(angle(p, a), angle(p, b));
  const normal = cross(a, b);
  const length = Math.hypot(...normal);
  if (length === 0) return toEnd;
  const n: Vector = [normal[0] / length, normal[1] / length, normal[2] / length];
  const across = Math.asin(Math.max(-1, Math.min(1, dot(p, n))));
  // The foot is between a and b when it is on b's side of a and on a's side of b.
  const foot: Vector = [p[0] - n[0] * dot(p, n), p[1] - n[1] * dot(p, n), p[2] - n[2] * dot(p, n)];
  const between = dot(cross(a, foot), n) >= 0 && dot(cross(foot, b), n) >= 0;
  return between ? Math.min(Math.abs(across), toEnd) : toEnd;
}

/**
 * Whether [lng, lat] is inside the polygon, by the even-odd rule over all its rings (so a hole is
 * outside). Planar in degrees: Natural Earth splits shapes at the antimeridian, so this holds.
 */
function contains(polygon: Polygon, lng: number, lat: number): boolean {
  let inside = false;
  for (const ring of polygon) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi = 0, yi = 0] = ring[i] ?? [];
      const [xj = 0, yj = 0] = ring[j] ?? [];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function distanceToPolygonKm(polygon: Polygon, from: GeoPoint): number {
  if (contains(polygon, from.lng, from.lat)) return 0;
  const p = vectorOf(from.lng, from.lat);
  let nearest = Math.PI;
  for (const ring of polygon) {
    const points = ring.map(([lng = 0, lat = 0]) => vectorOf(lng, lat));
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (a !== undefined && b !== undefined) nearest = Math.min(nearest, angleToSegment(p, a, b));
    }
  }
  return nearest * EARTH_RADIUS_KM;
}

/**
 * The country shapes in a Natural Earth admin-0 GeoJSON file, by `ISO_A2_EH`, not `ISO_A2`: in 110m
 * `ISO_A2` is `-99` for France and Norway. Pure: no I/O.
 */
export function countryEdges(geojson: unknown): CountryEdges {
  const byCountry = new Map<string, Polygon[]>();
  for (const { properties, geometry } of CountriesFile.parse(geojson).features) {
    if (properties.ISO_A2_EH === NO_ISO_CODE) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    byCountry.set(properties.ISO_A2_EH, [...(byCountry.get(properties.ISO_A2_EH) ?? []), ...polygons]);
  }
  return {
    distanceKm(country, from) {
      const polygons = byCountry.get(country);
      if (polygons === undefined) return null;
      return Math.min(...polygons.map((polygon) => distanceToPolygonKm(polygon, from)));
    },
  };
}

/** Reads the country shapes the globe shades (`public/geo/README.md` in the web app). */
export async function loadCountryEdges(): Promise<CountryEdges> {
  return countryEdges(JSON.parse(await readFile(COUNTRIES_URL, 'utf8')));
}
