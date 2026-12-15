import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { fireEvent, render, screen, within } from '@testing-library/angular';
import { App } from './app';
import { HEALTH_RETRY_DELAY_MS } from './core/health-warmup';
import { RUNTIME_CONFIG } from './core/runtime-config';
import { WEBGL_AVAILABLE } from './globe/webgl';

const HEALTH_URL = 'https://api.test/api/v1/health';

async function renderApp() {
  const view = await render(App, {
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: RUNTIME_CONFIG, useValue: { apiBaseUrl: 'https://api.test' } },
      { provide: HEALTH_RETRY_DELAY_MS, useValue: 0 },
      // jsdom has no WebGL.
      { provide: WEBGL_AVAILABLE, useValue: false },
    ],
  });
  return { ...view, http: TestBed.inject(HttpTestingController) };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('App warm-up (FR-4)', () => {
  it('disables Submit with "Waking measurement server…" while the health check is pending', async () => {
    const { http } = await renderApp();

    http.expectOne(HEALTH_URL);
    const submit = screen.getByRole('button', { name: 'Waking measurement server…' });
    expect(submit).toHaveProperty('disabled', true);
  });

  it('enables Submit once GET /api/v1/health succeeds, and shows the API version', async () => {
    const { http, detectChanges } = await renderApp();

    http.expectOne(HEALTH_URL).flush({ status: 'ok', version: 'abc1234' });
    detectChanges();

    const submit = await screen.findByRole('button', { name: 'Trace route' });
    expect(submit).toHaveProperty('disabled', false);
    expect(screen.getByText(/abc1234/)).toBeTruthy();
  });

  it('enables Submit when the health response carries a field it does not know', async () => {
    const { http, detectChanges } = await renderApp();

    http.expectOne(HEALTH_URL).flush({ status: 'ok', version: 'abc1234', uptime: 42 });
    detectChanges();

    const submit = await screen.findByRole('button', { name: 'Trace route' });
    expect(submit).toHaveProperty('disabled', false);
  });

  it('keeps waking and retries while the API is still starting', async () => {
    const { http, detectChanges } = await renderApp();

    http.expectOne(HEALTH_URL).flush('Bad gateway', { status: 502, statusText: 'Bad Gateway' });
    await tick();
    detectChanges();
    expect(screen.getByRole('button', { name: 'Waking measurement server…' })).toHaveProperty(
      'disabled',
      true,
    );

    http.expectOne(HEALTH_URL).flush({ status: 'ok', version: 'abc1234' });
    detectChanges();
    expect(await screen.findByRole('button', { name: 'Trace route' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('does not treat a malformed health response as success', async () => {
    const { http, detectChanges } = await renderApp();

    http.expectOne(HEALTH_URL).flush({ status: 'starting' });
    await tick();
    detectChanges();

    expect(screen.getByRole('button', { name: 'Waking measurement server…' })).toHaveProperty(
      'disabled',
      true,
    );
    http.expectOne(HEALTH_URL);
  });
});

describe('Credits (#41)', () => {
  it('credits RIPE IPmap, OurAirports and GeoLite2 for the locations of Hops', async () => {
    await renderApp();

    const credits = screen.getByRole('contentinfo');
    expect(credits.textContent).toContain('RIPE IPmap');
    expect(credits.textContent).toContain('GeoLite2');
    expect(credits.textContent).toContain('OurAirports');
    expect(screen.getByRole('link', { name: 'RIPE IPmap' }).getAttribute('href')).toBe('https://ipmap.ripe.net/');
  });
});

describe('About & privacy (FR-29, #74)', () => {
  const opener = () => screen.getByRole('button', { name: 'About & privacy' });
  const dialog = () => screen.getByRole('dialog', { name: 'About & privacy' });

  async function openAbout() {
    const view = await renderApp();
    opener().click();
    view.detectChanges();
    return view;
  }

  it('is closed until the Viewer asks for it', async () => {
    await renderApp();

    expect(screen.queryByRole('dialog', { name: 'About & privacy' })).toBeNull();
  });

  it('opens a modal dialog with its heading from the panel header', async () => {
    await openAbout();

    expect(within(dialog()).getByRole('heading', { name: 'About & privacy' })).toBeTruthy();
  });

  it('says the Route is measured from a Probe, and the animation is a Replay of measured round-trip times', async () => {
    await openAbout();

    const text = dialog().textContent;
    expect(text).toContain('The Route is measured from a Globalping Probe, not from your device.');
    expect(text).toContain('The animation is a Replay of the measured round-trip times, not live packets.');
  });

  it('says locations are approximate and Globalping measurement results are public', async () => {
    await openAbout();

    const text = dialog().textContent;
    expect(text).toContain('Locations are approximate.');
    expect(text).toContain('Globalping measurement results are public.');
  });

  it('credits RIPE IPmap, OurAirports and MaxMind GeoLite2, in MaxMind’s wording', async () => {
    await openAbout();

    const about = within(dialog());
    expect(dialog().textContent.replace(/\s+/g, ' ')).toContain(
      'This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.',
    );
    expect(about.getByRole('link', { name: 'https://www.maxmind.com' }).getAttribute('href')).toBe('https://www.maxmind.com');
    expect(about.getByRole('link', { name: 'RIPE IPmap' }).getAttribute('href')).toBe('https://ipmap.ripe.net/');
    expect(about.getByRole('link', { name: 'OurAirports' }).getAttribute('href')).toBe('https://ourairports.com/');
  });

  it('closes with its Close button and gives the focus back to the header button', async () => {
    const { detectChanges } = await openAbout();

    within(dialog()).getByRole('button', { name: 'Close' }).click();
    detectChanges();

    expect(screen.queryByRole('dialog', { name: 'About & privacy' })).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it('closes on Escape and gives the focus back to the header button', async () => {
    const { detectChanges } = await openAbout();

    within(dialog()).getByRole('button', { name: 'Close' }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    detectChanges();

    expect(screen.queryByRole('dialog', { name: 'About & privacy' })).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it('keeps the short credits line at the panel’s foot', async () => {
    await openAbout();

    const credits = screen.getByRole('contentinfo');
    expect(credits.textContent).toContain('RIPE IPmap');
    expect(credits.textContent).toContain('OurAirports');
    expect(credits.textContent).toContain('GeoLite2');
  });
});
