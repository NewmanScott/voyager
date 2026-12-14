import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { render, screen } from '@testing-library/angular';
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
