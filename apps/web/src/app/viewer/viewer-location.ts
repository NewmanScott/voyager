import { CountryCode, roundViewerPoint, type ViewerLocation } from '@voyager/contracts';
import { countryName } from '../globe/globe-route';

/** Where finding the Viewer Location has got to: nothing is asked for until the Viewer asks (FR-24). */
export type ViewerLocationState =
  | { status: 'idle' }
  | { status: 'locating' }
  | { status: 'located'; location: ViewerLocation }
  | { status: 'unavailable' };

/** The Viewer Location's marker: not a Hop, never on the Route, and the Replay ignores it (FR-15). */
export interface ViewerMarker {
  lat: number;
  lng: number;
  label: string;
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

/** The line under "Show my location" for a location with a point. */
function pointText({ source, city, country, accuracyRadiusKm }: ViewerLocation): string {
  if (source === 'browser') {
    const within = accuracyRadiusKm === null ? '' : `, to about ${accuracyRadiusKm} km`;
    return `${LABEL}: shown on the globe, from your browser${within}.`;
  }
  const where = city === null ? 'shown on the globe' : `near ${[city, country].filter((part) => part !== null).join(', ')}`;
  return `${LABEL}: ${where}, from your IP address (approximate).`;
}

/**
 * The Viewer Location as the page shows it: a marker where there is a point, and a line of text. A
 * country-only answer has no point, so it is named, not drawn (FR-25).
 */
export function viewerLocationView(state: ViewerLocationState): { marker: ViewerMarker | null; text: string | null } {
  switch (state.status) {
    case 'idle':
      return { marker: null, text: null };
    case 'locating':
      return { marker: null, text: 'Finding your location…' };
    case 'unavailable':
      return { marker: null, text: 'Location unavailable' };
    case 'located': {
      const { location } = state;
      if (location.point !== null) {
        return { marker: { ...location.point, label: LABEL }, text: pointText(location) };
      }
      const country = CountryCode.safeParse(location.country);
      if (country.success) return { marker: null, text: `You: somewhere in ${countryName(country.data)}` };
      return { marker: null, text: 'Location unavailable' };
    }
  }
}
