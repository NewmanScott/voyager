import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { By } from '@angular/platform-browser';
import { TestBed } from '@angular/core/testing';
import { render, screen } from '@testing-library/angular';
import { App } from '../app';
import { HEALTH_RETRY_DELAY_MS } from '../core/health-warmup';
import { RUNTIME_CONFIG } from '../core/runtime-config';
import { GLOBE_LIBRARY, GlobeViewComponent, type GlobeLibrary } from '../globe/globe-view';
import { WEBGL_AVAILABLE } from '../globe/webgl';
import { GEOLOCATION, type GeolocationLike, ViewerLocationService } from './viewer-location-service';

const API = 'https://api.test';
const VIEWER_LOCATION_URL = `${API}/api/v1/viewer-location`;

/** Stands in for `navigator.geolocation`: the test answers each request by hand. */
class FakeGeolocation implements GeolocationLike {
  readonly requests: { success: PositionCallback; error: PositionErrorCallback | null | undefined; options: PositionOptions | undefined }[] = [];

  getCurrentPosition(success: PositionCallback, error?: PositionErrorCallback | null, options?: PositionOptions): void {
    this.requests.push({ success, error, options });
  }

  /** Answers a request: the latest unless `request` names an earlier one. */
  answer(latitude: number, longitude: number, accuracy = 50, request = -1): void {
    const coords = { latitude, longitude, accuracy } as GeolocationCoordinates;
    this.requests.at(request)?.success({ coords, timestamp: 0 } as GeolocationPosition);
  }

  /** 1 is PERMISSION_DENIED, 2 POSITION_UNAVAILABLE, 3 TIMEOUT. */
  fail(code: 1 | 2 | 3, request = -1): void {
    this.requests.at(request)?.error?.({ code, message: 'no' } as GeolocationPositionError);
  }
}

async function renderPage({
  webGl = true,
  geolocation = new FakeGeolocation(),
  globe = () => new Promise<GlobeLibrary>(() => undefined),
}: { webGl?: boolean; geolocation?: FakeGeolocation | null; globe?: () => Promise<GlobeLibrary> } = {}) {
  const view = await render(App, {
    providers: [
      { provide: WEBGL_AVAILABLE, useValue: webGl },
      { provide: GLOBE_LIBRARY, useValue: globe },
      { provide: GEOLOCATION, useValue: geolocation },
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: RUNTIME_CONFIG, useValue: { apiBaseUrl: API } },
      { provide: HEALTH_RETRY_DELAY_MS, useValue: 0 },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  http.expectOne(`${API}/api/v1/health`).flush({ status: 'ok', version: 'abc1234' });
  view.detectChanges();
  /** The Viewer Location's marker as the globe is given it. */
  const viewerMarker = () => (view.fixture.debugElement.query(By.directive(GlobeViewComponent)).componentInstance as GlobeViewComponent).viewer();
  const showMyLocation = () => {
    screen.getByRole('button', { name: 'Show my location' }).click();
    view.detectChanges();
  };
  return { ...view, http, geolocation, viewerMarker, showMyLocation };
}

const status = () => screen.getByTestId('viewer-location-status').textContent.trim();

describe('Showing the Viewer Location (FR-24 to FR-27)', () => {
  it('asks for nothing when the page loads: only the "Show my location" control asks (FR-24)', async () => {
    const { geolocation, http } = await renderPage();

    expect(geolocation?.requests).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Show my location' })).toBeTruthy();
    http.verify();
  });

  it("asks the browser once, for a low-accuracy fix within 10 s, and marks it on the globe without sending it anywhere", async () => {
    const { geolocation, http, viewerMarker, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    expect(status()).toBe('Finding your location…');
    expect(geolocation?.requests).toHaveLength(1);
    expect(geolocation?.requests[0]?.options).toMatchObject({ enableHighAccuracy: false, timeout: 10_000 });

    geolocation?.answer(53.80081, -1.54912);
    detectChanges();

    expect(viewerMarker()).toEqual({ point: { lat: 53.8, lng: -1.5 }, label: 'You (not the trace origin)' });
    expect(status()).toBe('Shown as the blue ring, from your browser, to about 10 km.');
    // FR-26: the coordinates never reach the API.
    http.verify();
  });

  it.each([
    ['denied', 1],
    ['unavailable', 2],
    ['timed out', 3],
  ] as const)("falls back to the Viewer's IP when geolocation is %s (FR-25)", async (_why, code) => {
    const { geolocation, http, viewerMarker, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    geolocation?.fail(code);
    http
      .expectOne(VIEWER_LOCATION_URL)
      .flush({ source: 'ip', city: 'London', country: 'GB', point: { lat: 51.5, lng: -0.1 }, accuracyRadiusKm: 10 });
    detectChanges();

    expect(viewerMarker()).toEqual({ point: { lat: 51.5, lng: -0.1 }, label: 'You (not the trace origin)' });
    expect(status()).toBe('Shown as the blue ring, near London, GB, from your IP address (approximate).');
  });

  it('falls back to the IP when the browser has no geolocation at all', async () => {
    const { http, showMyLocation, detectChanges } = await renderPage({ geolocation: null });

    showMyLocation();
    http.expectOne(VIEWER_LOCATION_URL).flush({ source: 'ip', city: null, country: 'BT', point: null, accuracyRadiusKm: null });
    detectChanges();

    expect(status()).toBe('You (not the trace origin): somewhere in Bhutan');
  });

  it('names the country, with no marker, when the IP is known only to a country', async () => {
    const { geolocation, http, viewerMarker, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    geolocation?.fail(1);
    http.expectOne(VIEWER_LOCATION_URL).flush({ source: 'ip', city: null, country: 'BT', point: null, accuracyRadiusKm: null });
    detectChanges();

    expect(viewerMarker()).toBeNull();
    expect(status()).toBe('You (not the trace origin): somewhere in Bhutan');
  });

  it('says "Location unavailable" when neither knows, and the page carries on', async () => {
    const { geolocation, http, viewerMarker, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    geolocation?.fail(1);
    http.expectOne(VIEWER_LOCATION_URL).flush({ source: 'ip', city: null, country: null, point: null, accuracyRadiusKm: null });
    detectChanges();

    expect(viewerMarker()).toBeNull();
    expect(status()).toBe('Location unavailable');
    expect(screen.getByRole('button', { name: 'Trace route' })).toHaveProperty('disabled', false);
  });

  it('says "Location unavailable" when the fallback fails or answers something unexpected', async () => {
    const { geolocation, http, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    geolocation?.fail(1);
    http.expectOne(VIEWER_LOCATION_URL).flush('Bad gateway', { status: 502, statusText: 'Bad Gateway' });
    detectChanges();
    expect(status()).toBe('Location unavailable');

    showMyLocation();
    geolocation?.fail(1);
    http.expectOne(VIEWER_LOCATION_URL).flush({ lat: 1, lng: 2 });
    detectChanges();
    expect(status()).toBe('Location unavailable');
  });

  /** Asks again while still looking: the button waits, so only the service can be asked twice. */
  const locateAgain = () => {
    TestBed.inject(ViewerLocationService).locate();
  };

  it('ignores the answer to an earlier request once it has been asked again', async () => {
    const { geolocation, http, viewerMarker, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    locateAgain();
    geolocation?.answer(10, 20, 50, 0);
    geolocation?.fail(1, 0);
    detectChanges();

    expect(viewerMarker()).toBeNull();
    expect(status()).toBe('Finding your location…');
    http.expectNone(VIEWER_LOCATION_URL);

    geolocation?.answer(53.80081, -1.54912);
    detectChanges();
    expect(viewerMarker()).toEqual({ point: { lat: 53.8, lng: -1.5 }, label: 'You (not the trace origin)' });
  });

  it('drops the fallback of an earlier request once it has been asked again', async () => {
    const { geolocation, http, viewerMarker, showMyLocation, detectChanges } = await renderPage();

    showMyLocation();
    geolocation?.fail(1);
    const stale = http.expectOne(VIEWER_LOCATION_URL);
    locateAgain();
    geolocation?.answer(53.80081, -1.54912);
    detectChanges();

    expect(stale.cancelled).toBe(true);
    expect(viewerMarker()).toEqual({ point: { lat: 53.8, lng: -1.5 }, label: 'You (not the trace origin)' });
  });

  it('is hidden without WebGL, where there is nowhere to draw it (FR-27)', async () => {
    await renderPage({ webGl: false });

    expect(screen.queryByRole('button', { name: 'Show my location' })).toBeNull();
  });

  it('is hidden when the globe could not be loaded', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { detectChanges } = await renderPage({ globe: () => Promise.reject(new Error('chunk failed')) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    detectChanges();

    expect(screen.queryByRole('button', { name: 'Show my location' })).toBeNull();
    quiet.mockRestore();
  });
});
