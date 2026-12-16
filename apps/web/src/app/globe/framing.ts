import type { GeoPoint } from '@voyager/contracts';

/** The highest the camera goes, in globe radii above the surface: the zoom's limit too (FR-16). */
export const MAX_ALTITUDE = 5;

/**
 * How far from the camera's axis a point may be and still be comfortably in view. globe.gl's camera
 * sees 25° either side vertically; a phone's portrait globe sees less across, so this leaves room.
 */
const HALF_FIELD_RAD = (15 * Math.PI) / 180;

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

function unitVector({ lat, lng }: GeoPoint): [number, number, number] {
  const [phi, lambda] = [toRad(lat), toRad(lng)];
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

/**
 * The camera view that shows every point at once (#26): aimed at their middle on the sphere, and
 * raised until the farthest is within view. Never lower than `altitude`, the camera's now, so a
 * Viewer who zoomed out stays zoomed out; never higher than `MAX_ALTITUDE`. Pure.
 */
export function framePoints(points: readonly GeoPoint[], altitude: number): GeoPoint & { altitude: number } {
  const vectors = points.map(unitVector);
  const sum = vectors.reduce(([x, y, z], [a, b, c]) => [x + a, y + b, z + c], [0, 0, 0]);
  const length = Math.hypot(...sum);
  // Points that cancel out (on opposite sides) have no middle: keep the last in view, from as high as allowed.
  if (length < 1e-9) {
    const last = points.at(-1) ?? { lat: 0, lng: 0 };
    return { lat: last.lat, lng: last.lng, altitude: MAX_ALTITUDE };
  }
  const centre = sum.map((part) => part / length);
  const [cx, cy, cz] = centre as [number, number, number];
  const widest = Math.max(...vectors.map(([x, y, z]) => Math.acos(Math.min(1, x * cx + y * cy + z * cz))));
  // A point `widest` from the middle, seen from (1 + a) radii out, is HALF_FIELD off the axis when
  // 1 + a = cos(widest) + sin(widest) / tan(HALF_FIELD). Past 90° it is round the back: no altitude shows it.
  const needed = widest >= Math.PI / 2 ? MAX_ALTITUDE : Math.cos(widest) + Math.sin(widest) / Math.tan(HALF_FIELD_RAD) - 1;
  return {
    lat: toDeg(Math.asin(cz)),
    lng: toDeg(Math.atan2(cy, cx)),
    altitude: Math.min(MAX_ALTITUDE, Math.max(altitude, needed)),
  };
}

/**
 * Whether the globe hides `point` from a camera at `camera` (#77): globe.gl's own test for its
 * elements, so what is placed outside globe.gl hides at the same horizon as its markers. Altitudes
 * are in globe radii above the surface. Pure.
 */
export function isBehindGlobe(point: GeoPoint & { altitude: number }, camera: GeoPoint & { altitude: number }): boolean {
  const scale = (vector: [number, number, number], by: number) => vector.map((part) => part * by) as [number, number, number];
  const eye = scale(unitVector(camera), 1 + camera.altitude);
  const at = scale(unitVector(point), 1 + point.altitude);
  const eyeDistance = Math.hypot(...eye);
  // The distance from the camera to the horizon, and the angle the globe takes up either side of its centre.
  const horizonDistance = Math.sqrt(Math.max(0, eyeDistance ** 2 - 1));
  const globeAngle = Math.acos(horizonDistance / eyeDistance);
  const distance = Math.hypot(eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]);
  if (distance < horizonDistance) return false;
  const pointDistance = Math.hypot(...at);
  const angle = Math.acos((eyeDistance ** 2 + distance ** 2 - pointDistance ** 2) / (2 * eyeDistance * distance));
  return angle < globeAngle;
}
