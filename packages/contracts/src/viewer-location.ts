import { z } from 'zod';
import { GeoLocation, type GeoPoint } from './trace.js';

/** The Viewer Location route, relative to `API_PREFIX` (api.md §1). */
export const VIEWER_LOCATION_ROUTE = '/viewer-location';

/**
 * The Viewer Location: the Viewer's approximate position, never the Origin (ADR-0003). From the
 * browser's geolocation (`browser`, which never leaves the browser) or from the Viewer's IP in
 * GeoLite2 City (`ip`, what `GET /viewer-location` answers). Its point is rounded to 0.1° (FR-26).
 */
export const ViewerLocation = GeoLocation.extend({ source: z.enum(['ip', 'browser']) });
export type ViewerLocation = z.infer<typeof ViewerLocation>;

/** One coordinate to 0.1°, halves away from zero, never `-0`. */
function roundToTenth(degrees: number): number {
  return (Math.sign(degrees) * Math.round(Math.abs(degrees) * 10)) / 10 + 0;
}

/** A Viewer's point rounded to 0.1° (about 10 km) before anything else sees it (FR-26, security.md §9). */
export function roundViewerPoint({ lat, lng }: GeoPoint): GeoPoint {
  return { lat: roundToTenth(lat), lng: roundToTenth(lng) };
}
