import { expect, test } from '@playwright/test';
import { API_BASE_URL } from './servers';

// Diagnostic for #80, never merged: does the globe stop drawing on CI, and what is over it?
test.beforeEach(async ({ page }) => {
  await page.route('**/config.json', (route) => route.fulfill({ json: { apiBaseUrl: API_BASE_URL } }));
  await page.addInitScript(() => {
    const w = window as unknown as { __draws: number; __rafs: number };
    w.__draws = 0;
    w.__rafs = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => { w.__rafs++; return raf(cb); };
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      const ctx = (get as (...a: unknown[]) => unknown).apply(this, args) as Record<string, unknown> | null;
      if (ctx && typeof ctx['drawElements'] === 'function' && !(ctx as { __wrapped?: boolean }).__wrapped) {
        (ctx as { __wrapped?: boolean }).__wrapped = true;
        for (const name of ['drawElements', 'drawArrays']) {
          const original = ctx[name] as (...a: unknown[]) => unknown;
          ctx[name] = (...a: unknown[]) => { w.__draws++; return original.apply(ctx, a); };
        }
      }
      return ctx;
    } as typeof get;
  });
});

for (let run = 0; run < 3; run++) {
  test(`probe ${run}: drawing and overlay over time`, async ({ page }) => {
    test.setTimeout(90_000);
    page.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
    page.on('pageerror', (e) => { console.log('page error:', e.message); });
    await page.goto('/');
    await page.getByLabel('Website URL').fill('http://1.1.1.1/');
    await page.getByRole('button', { name: 'Trace route' }).click();
    await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready', { timeout: 30_000 });
    const sample = () => page.evaluate(() => {
      const w = window as unknown as { __draws: number; __rafs: number };
      return {
        t: Math.round(performance.now()),
        draws: w.__draws,
        rafs: w.__rafs,
        markers: [...document.querySelectorAll('.globe-marker')].map((m) => m.getAttribute('aria-label')),
        overlay: document.querySelectorAll('.globe-canvas [style*="pointer-events: none"] > *').length,
        webgl: !!document.querySelector('app-globe-view canvas'),
      };
    });
    for (let i = 0; i < 8; i++) {
      console.log(`probe ${run} sample ${i}: ${JSON.stringify(await sample())}`);
      await page.waitForTimeout(2000);
    }
  });
}
