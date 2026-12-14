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
  // Enriched while `enriching`: no recorded Hop is in the GeoLite2 test databases.
  await expect(rows.nth(6)).toContainText('Not placed: no location');
  await expect(page.getByText('3 of 3 Responding Hops could not be placed on the globe')).toBeVisible();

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

test('an enriched Hop shows its approximate location, or why it is not placed on the globe', async ({ page }) => {
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();

  // London in the GeoLite2 test database: 3.1 ms from the recording's Probe in Ashburn is too fast.
  await page.getByLabel('Website URL').fill('http://81.2.69.142/');
  await submit.click();

  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');
  const destination = page.getByRole('region', { name: 'Hops' }).getByRole('row').nth(6);
  await expect(destination).toContainText('London, GB (approximate)');
  await expect(destination).toContainText('Not placed: implausible location for its round-trip time');
  // FR-10: the Summary gives the Destination's approximate location too.
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText(
    'Destination location: London, GB (approximate)',
  );
});

test('a Hop can be inspected from the hop list by keyboard, with why it is not on the globe (#24)', async ({ page }) => {
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled();
  await page.getByLabel('Website URL').fill('http://1.1.1.1/');
  await submit.click();
  await expect(page.getByTestId('phase-announcement')).toHaveText('Phase: Ready');

  const hopButton = page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 6' });
  await hopButton.focus();
  await page.keyboard.press('Enter');

  // A Hop with no marker has its popup under its row, where the Viewer is, never on the globe.
  const popup = page.getByRole('region', { name: 'Hops' }).getByRole('dialog', { name: 'Hop 6' });
  await expect(popup).toBeVisible();
  await expect(popup).toBeInViewport({ ratio: 1 });
  await expect(popup).toContainText('Destination (Hop 6)');
  await expect(popup).toContainText('Not placed: no location');

  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(hopButton).toBeFocused();

  // A Silent Hop has no marker either: Space opens it too.
  await page.getByRole('region', { name: 'Hops' }).getByRole('button', { name: 'Hop 4' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog', { name: 'Hop 4' })).toContainText('Silent: did not answer');
});
