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

for (let run = 0; run < 3; run++) {
  test(`probe43 ${run}: where the placed Hop's popup goes`, async ({ page }) => {
    test.setTimeout(90_000);
    const placeDestination = (hop: unknown): unknown =>
      typeof hop === 'object' && hop !== null && 'index' in hop && hop.index === 6 && 'enriched' in hop && hop.enriched
        ? { ...hop, location: { city: 'Washington', country: 'US', point: { lat: 38.9, lng: -77.04 }, accuracyRadiusKm: 20 }, placement: { placed: true, source: 'geolite2' } }
        : hop;
    let fulfilled = 0;
    await page.route(`${API_BASE_URL}/api/v1/traces/*/events`, async (route) => {
      const response = await route.fetch();
      const text = await response.text();
      const body = text.replace(/^event: (\w+)\ndata: (.*)$/gm, (_l, event: string, data: string) => {
        const parsed: unknown = JSON.parse(data);
        const changed = event === 'hop' ? placeDestination(parsed)
          : event === 'completed' && typeof parsed === 'object' && parsed !== null && 'hops' in parsed && Array.isArray(parsed.hops)
            ? { ...parsed, hops: parsed.hops.map(placeDestination) } : parsed;
        return `event: ${event}\ndata: ${JSON.stringify(changed)}`;
      });
      fulfilled++;
      console.log(`probe43 ${run}: events request ${fulfilled}, ${text.length} bytes, hop-6 lines ${(text.match(/"index":6/g) ?? []).length}`);
      await route.fulfill({ response, body });
    });
    await page.goto('/');
    await page.getByLabel('Website URL').fill('http://1.1.1.1/');
    await page.getByRole('button', { name: 'Trace route' }).click();
    await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready', { timeout: 30_000 });
    await page.getByRole('tab', { name: /^Hops/ }).click();
    const hopButton = page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 6' });
    page.on('console', (m) => { if (m.text().startsWith('EV ')) console.log(`probe43 ${run} ${m.text()}`); });
    await page.evaluate(() => {
      const g = globalThis as unknown as { document: { addEventListener(t: string, f: (e: { type: string; target: { tagName?: string; textContent?: string | null; className?: unknown } | null; clientX?: number; isTrusted: boolean }) => void, c: boolean): void; activeElement: { tagName?: string; textContent?: string | null } | null }; console: { log(s: string): void } };
      for (const type of ['keydown', 'keyup', 'click', 'mousedown', 'focusin', 'focusout']) {
        g.document.addEventListener(type, (e) => {
          const t = e.target;
          g.console.log(`EV ${Math.round(performance.now())} ${e.type} ${t?.tagName ?? '?'} "${(t?.textContent ?? '').trim().slice(0, 30)}" x=${e.clientX ?? '-'} trusted=${e.isTrusted}`);
        }, true);
      }
    });
    await hopButton.focus();
    const focused = await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { textContent: string | null } | null } }).document.activeElement?.textContent?.trim().slice(0, 40));
    console.log(`probe43 ${run} focused before Enter: ${focused}`);
    await page.keyboard.press('Enter');
    for (let i = 0; i < 24; i++) {
      const n = await page.locator('[role="dialog"]').count();
      const chip = await page.locator('app-hop-strip .chip.selected').count();
      const more = await page.evaluate(() => {
        const g = globalThis as unknown as { __draws?: number; document: { querySelectorAll(s: string): ArrayLike<{ isConnected: boolean; parentElement: { className: string } | null }> } };
        const hosts = Array.from(g.document.querySelectorAll('app-hop-popup'));
        return { draws: g.__draws ?? -1, anchors: g.document.querySelectorAll('.globe-popup-anchor').length, popupHosts: hosts.length, hostParent: hosts[0]?.parentElement?.className ?? null };
      });
      console.log(`probe43 ${run} t+${i * 250}ms dialogs=${n} selectedChips=${chip} ${JSON.stringify(more)}`);
      await page.waitForTimeout(250);
    }
    for (let i = 0; i < 2; i++) {
      const state = await page.evaluate(() => {
        const d = (globalThis as unknown as { document: { querySelectorAll(s: string): ArrayLike<{ getAttribute(n: string): string | null; parentElement: { className: string; tagName: string } | null; closest(s: string): unknown; textContent: string | null }> } }).document;
        const dialogs = Array.from(d.querySelectorAll('[role="dialog"]')).map((e) => ({
          label: e.getAttribute('aria-label') ?? e.getAttribute('aria-labelledby'),
          parent: e.parentElement ? `${e.parentElement.tagName}.${e.parentElement.className}` : null,
          inGlobe: !!e.closest('app-globe-view'),
          inStrip: !!e.closest('app-hop-strip'),
          text: (e.textContent ?? '').slice(0, 80),
        }));
        const markers = Array.from(d.querySelectorAll('.globe-marker')).map((m) => m.getAttribute('aria-label'));
        const anchors = d.querySelectorAll('.globe-popup-anchor').length;
        const row6 = Array.from(d.querySelectorAll('tr')).map((r) => r.textContent ?? '').find((t) => t.includes('Hop 6'))?.slice(0, 160);
        return { dialogs, markers, anchors, row6 };
      });
      console.log(`probe43 ${run} sample ${i}: ${JSON.stringify(state)}`);
      await page.waitForTimeout(2000);
    }
  });
}
