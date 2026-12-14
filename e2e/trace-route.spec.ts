import { expect, test } from '@playwright/test';
import { API_BASE_URL } from './servers';

test.beforeEach(async ({ page }) => {
  // The runtime config the static site would serve, pointing at the API started for this run.
  await page.route('**/config.json', (route) => route.fulfill({ json: { apiBaseUrl: API_BASE_URL } }));
});

test('submitting a Target streams its Route into the hop list until the Trace is ready', async ({ page }) => {
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();

  // An IP literal is its own Destination: no DNS lookup, so the run needs no network at all.
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();

  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');
  const hops = page.getByRole('region', { name: 'Hops' });
  const rows = hops.getByRole('row');
  await expect(rows).toHaveCount(1 + 6);
  await expect(rows.nth(1)).toContainText('Internal hop');
  await expect(rows.nth(4)).toContainText('No response');
  await expect(rows.nth(6)).toContainText('1.1.1.1');
  await expect(hops).not.toContainText('192.168.1.1');

  const summary = page.getByRole('region', { name: 'Summary' });
  await expect(summary).toContainText('6 Hops: 3 responding, 1 silent, 2 internal');
  await expect(summary).toContainText('Destination reached');
  await expect(summary).toContainText('Total RTT to destination: 3.6 ms');

  // From the same Probe as the Route (#20).
  const httpCheck = page.getByRole('region', { name: 'HTTP Check' });
  await expect(httpCheck).toContainText('HTTP 200 over HTTP/2');
  await expect(httpCheck).toContainText('First byte');
  await expect(httpCheck).toContainText('21 ms');
});
