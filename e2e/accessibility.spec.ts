import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations } from './axe';
import { API_BASE_URL, WEB_PORT } from './servers';

const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;

/**
 * axe scans every main state of the page at both widths (NFR-4, #75). A state is a name and the
 * steps a Viewer takes to reach it: a later ticket adds its state as one more line here.
 */
const STATES: { name: string; reach: (page: Page) => Promise<void>; narrowOnly?: boolean }[] = [
  { name: 'the idle page', reach: async () => {} },
  { name: 'a ready Trace with the Walkthrough open', reach: readyWithWalkthroughOpen },
  { name: 'a failed Trace', reach: failed },
  { name: 'About & privacy open', reach: aboutOpen },
  // The bottom sheet is a narrow screen's (#73); the docked panel has no other state.
  { name: 'a ready Trace, the bottom sheet collapsed', reach: ready, narrowOnly: true },
  { name: 'a ready Trace, the bottom sheet expanded', reach: readyWithSheetExpanded, narrowOnly: true },
];

const WIDTHS = [
  { width: 1100, height: 800 },
  { width: 390, height: 844 },
];

test.beforeEach(async ({ page }) => {
  // The runtime config the static site would serve, pointing at the API started for this run.
  await page.route('**/config.json', (route) => route.fulfill({ json: { apiBaseUrl: API_BASE_URL } }));
});

for (const viewport of WIDTHS) {
  test.describe(`at ${viewport.width} px`, () => {
    test.use({ viewport });

    for (const state of STATES.filter((state) => !state.narrowOnly || viewport.width < 760)) {
      test(`${state.name} has no WCAG 2.2 AA violations outside the globe`, async ({ page }) => {
        // Software-rendered WebGL slows every step while the globe draws.
        test.slow();
        await page.goto('/');
        await expect(page.getByRole('button', { name: 'Trace route' })).toBeEnabled();
        await state.reach(page);
        await expectNoAccessibilityViolations(page);
      });
    }
  });
}

/** Traces 1.1.1.1 from the fake Trace Source to `ready`. */
async function ready(page: Page): Promise<void> {
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await page.getByRole('button', { name: 'Trace route' }).click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready', { timeout: 15_000 });
}

/** On a narrow screen, expands the bottom sheet to show the tabs (#73); a wide screen shows them already. */
async function expandSheet(page: Page): Promise<void> {
  const handle = page.getByRole('button', { name: 'Trace details' });
  if (await handle.isVisible()) {
    await handle.click();
    await expect(handle).toHaveAttribute('aria-expanded', 'true');
  }
}

/** A ready Trace with the bottom sheet expanded (#73). */
async function readyWithSheetExpanded(page: Page): Promise<void> {
  await ready(page);
  await expandSheet(page);
  await expect(page.getByRole('tablist')).toBeVisible();
}

/** A ready Trace with its Walkthrough open. */
async function readyWithWalkthroughOpen(page: Page): Promise<void> {
  await ready(page);
  await expandSheet(page);
  await page.getByRole('tab', { name: 'Walkthrough', exact: true }).click();
  await page.getByRole('button', { name: 'Walk through this Trace' }).click();
  await expect(page.getByRole('region', { name: 'Walkthrough' }).getByRole('heading', { level: 3 })).toBeFocused();
}

/**
 * A Trace that times out before any Hop (TRACE_TIMEOUT), which shows the error box and keeps a
 * Walkthrough. The fake Trace Source never times out, so the Trace's event stream is answered here.
 */
async function failed(page: Page): Promise<void> {
  const at = new Date().toISOString();
  const events = [
    ['phase', { phase: 'failed', at }],
    ['failed', { code: 'TRACE_TIMEOUT', message: 'No Hop arrived in time.', at }],
  ] as const;
  await page.route(`${API_BASE_URL}/api/v1/traces/*/events`, (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      // The stream is cross-origin, as the API's own is: without this the browser refuses it.
      headers: { 'Access-Control-Allow-Origin': WEB_ORIGIN },
      body: events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''),
    }),
  );
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await page.getByRole('button', { name: 'Trace route' }).click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Failed');
}

/** Opens the About & privacy dialog from the panel header (#74). */
async function aboutOpen(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'About & privacy' }).click();
  await expect(page.getByRole('dialog', { name: 'About & privacy' })).toBeVisible();
}
