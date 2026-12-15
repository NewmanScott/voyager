import { CountryCode, roundViewerPoint, type GeoPoint, type ViewerLocation } from '@voyager/contracts';
import { countryName } from '../core/country-name';

/** Where finding the Viewer Location has got to: nothing is asked for until the Viewer asks (FR-24). */
export type ViewerLocationState =
  | { status: 'idle' }
  | { status: 'locating' }
  | { status: 'located'; location: ViewerLocation }
  | { status: 'unavailable' };

/** The Viewer Location's marker: not a Hop, never on the Route, and the Replay ignores it (FR-15). */
export interface ViewerMarker {
  point: GeoPoint;
  label: string;
}

/** The Viewer Location as the page shows it: the marker, the line under the control, and whether it is still looking. */
export interface ViewerLocationView {
  marker: ViewerMarker | null;
  text: string | null;
  /** Looking: "Show my location" waits for the answer. */
  locating: boolean;
}

/** The parts of the browser's `GeolocationCoordinates` read here. */
export interface BrowserCoordinates {
  latitude: number;
  longitude: number;
  /** In metres. */
  accuracy: number;
}

/** Rounding to 0.1° moves a point by up to about 8 km: no fix is shown as finer than this. */
const ROUNDED_ACCURACY_KM = 10;

const LABEL = 'You (not the trace origin)';
/** How the status line names the marker: its colour and shape (globe-view.css `.globe-viewer`). */
const MARKER_NAME = 'Shown as the blue ring';

/**
 * The browser's position as a Viewer Location, rounded to 0.1° before anything else sees it. It
 * stays in the browser: never sent to the API, never stored (FR-26, security.md §9).
 */
export function fromBrowserPosition({ latitude, longitude, accuracy }: BrowserCoordinates): ViewerLocation {
  return {
    source: 'browser',
    city: null,
    country: null,
    point: roundViewerPoint({ lat: latitude, lng: longitude }),
    accuracyRadiusKm: Math.max(ROUNDED_ACCURACY_KM, Math.ceil(accuracy / 1000)),
  };
}

const UNAVAILABLE: ViewerLocationView = { marker: null, text: 'Location unavailable', locating: false };

/**
 * The line under "Show my location" for a location with a point. It names the marker, as a touch
 * screen can't show the marker's own label (the tooltip).
 */
function pointText({ source, city, country, accuracyRadiusKm }: ViewerLocation): string {
  if (source === 'browser') {
    const within = accuracyRadiusKm === null ? '' : `, to about ${accuracyRadiusKm} km`;
    return `${MARKER_NAME}, from your browser${within}.`;
  }
  const near = city === null ? '' : `, near ${[city, country].filter((part) => part !== null).join(', ')}`;
  return `${MARKER_NAME}${near}, from your IP address (approximate).`;
}

/**
 * The Viewer Location as the page shows it: a marker where there is a point, and a line of text. A
 * country-only answer has no point, so it is named, not drawn (FR-25).
 */
export function viewerLocationView(state: ViewerLocationState): ViewerLocationView {
  switch (state.status) {
    case 'idle':
      return { marker: null, text: null, locating: false };
    case 'locating':
      return { marker: null, text: 'Finding your location…', locating: true };
    case 'unavailable':
      return UNAVAILABLE;
    case 'located': {
      const { location } = state;
      if (location.point !== null) {
        return { marker: { point: location.point, label: LABEL }, text: pointText(location), locating: false };
      }
      // No marker carries the label here, so the line says it is not the Origin itself.
      const country = CountryCode.safeParse(location.country);
      if (country.success) return { marker: null, text: `${LABEL}: somewhere in ${countryName(country.data)}`, locating: false };
      return UNAVAILABLE;
    }
  }
}
