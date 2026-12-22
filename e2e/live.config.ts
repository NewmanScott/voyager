import { defineConfig, devices } from '@playwright/test';

/** The live web app by default; `LIVE_WEB_URL` points the check at another deploy. */
const LIVE_WEB_URL = process.env['LIVE_WEB_URL'] ?? 'https://voyager-web-4pqe.onrender.com';

/**
 * The live browser check (#51, docs/agents/workflow.md step 8): one real Trace through the deployed
 * web app and API. Run it with `npm run e2e:live`, never on CI: it starts no server, and its result
 * depends on the live Trace Source. `npm run e2e` (playwright.config.ts) skips e2e/live/.
 */
export default defineConfig({
  testDir: './live',
  testMatch: '*.spec.ts',
  outputDir: '../test-results/live',
  workers: 1,
  retries: 0,
  // The free-plan API can take a minute to wake (docs/deployment.md), and a real Trace a few more.
  timeout: 5 * 60_000,
  reporter: 'list',
  use: {
    baseURL: LIVE_WEB_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
