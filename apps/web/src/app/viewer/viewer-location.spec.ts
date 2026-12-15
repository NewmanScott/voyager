import type { ViewerLocation } from '@voyager/contracts';
import { fromBrowserPosition, viewerLocationView } from './viewer-location';

const NOWHERE: ViewerLocation = { source: 'ip', city: null, country: null, point: null, accuracyRadiusKm: null };

describe('fromBrowserPosition: what the browser gives, rounded before anything else sees it (FR-26)', () => {
  it('rounds the coordinates to 0.1°', () => {
    expect(fromBrowserPosition({ latitude: 53.80081, longitude: -1.54912, accuracy: 35 })).toEqual({
      source: 'browser',
      city: null,
      country: null,
      point: { lat: 53.8, lng: -1.5 },
      accuracyRadiusKm: 10,
    });
  });

  it('keeps a coarse fix as coarse as the browser says', () => {
    expect(fromBrowserPosition({ latitude: 10, longitude: 20, accuracy: 25_400 }).accuracyRadiusKm).toBe(26);
  });
});

describe('viewerLocationView: the Viewer Location as a marker and a line of text (FR-15, FR-25)', () => {
  it('shows nothing before the Viewer asks (FR-24)', () => {
    expect(viewerLocationView({ status: 'idle' })).toEqual({ marker: null, text: null, locating: false });
  });

  it('says it is looking while it looks, and only then', () => {
    expect(viewerLocationView({ status: 'locating' })).toEqual({ marker: null, text: 'Finding your location…', locating: true });
  });

  it('marks a browser location on the globe, labelled as not the trace origin, and the text names the marker', () => {
    const location: ViewerLocation = { ...NOWHERE, source: 'browser', point: { lat: 53.8, lng: -1.5 }, accuracyRadiusKm: 10 };

    expect(viewerLocationView({ status: 'located', location })).toEqual({
      marker: { point: { lat: 53.8, lng: -1.5 }, label: 'You (not the trace origin)' },
      text: 'Shown as the blue ring, from your browser, to about 10 km.',
      locating: false,
    });
  });

  it("marks the city of the Viewer's IP, saying where it came from", () => {
    const location: ViewerLocation = { source: 'ip', city: 'London', country: 'GB', point: { lat: 51.5, lng: -0.1 }, accuracyRadiusKm: 10 };

    expect(viewerLocationView({ status: 'located', location })).toEqual({
      marker: { point: { lat: 51.5, lng: -0.1 }, label: 'You (not the trace origin)' },
      text: 'Shown as the blue ring, near London, GB, from your IP address (approximate).',
      locating: false,
    });
  });

  it('names only the country, with no marker, still saying it is not the trace origin', () => {
    const location: ViewerLocation = { ...NOWHERE, country: 'BT' };

    expect(viewerLocationView({ status: 'located', location })).toEqual({
      marker: null,
      text: 'You (not the trace origin): somewhere in Bhutan',
      locating: false,
    });
  });

  it('says "Location unavailable" when nothing is known', () => {
    expect(viewerLocationView({ status: 'located', location: NOWHERE })).toEqual({ marker: null, text: 'Location unavailable', locating: false });
    expect(viewerLocationView({ status: 'unavailable' })).toEqual({ marker: null, text: 'Location unavailable', locating: false });
  });
});
