import { test as base } from '@playwright/test';
import { API_BASE_URL } from './servers';

/**
 * Every spec imports `test` and `expect` from here (#83). Each page is served the runtime config the
 * static site would serve, pointing at the API started for this run; without it the page loads against
 * no API and fails as if the app were broken.
 */
export const test = base.extend<{ runtimeConfig: undefined }>({
  runtimeConfig: [
    async ({ page }, use) => {
      await page.route('**/config.json', (route) => route.fulfill({ json: { apiBaseUrl: API_BASE_URL } }));
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
