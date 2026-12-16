import { defineConfig, devices } from '@playwright/test';
import { GEOLITE_TEST_PATHS } from '../apps/api/src/enrichment/fake-geolite';
import { API_BASE_URL, API_PORT, WEB_PORT } from './servers';

/**
 * The main flow end to end (testing.md §1): the real web app against the real API, with the API
 * set to `TRACE_SOURCE=fake` so every Route is played back from the shared recordings and nothing
 * leaves the machine.
 */
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results',
  forbidOnly: !!process.env['CI'],
  // One browser at a time. Each test draws the globe in software WebGL (SwiftShader), and two of them
  // at once (trace-route and accessibility in parallel) starve the page's main thread: tab clicks took
  // 8-15 s and the first three trace-route tests timed out, on build/mvp as on #70. Not tried apart
  // again on #68: one browser alone still needs 60 s for the longest tests.
  workers: 1,
  // Even alone, the page in software WebGL answers a click in about 2 s: globe.gl draws the globe on
  // every animation frame (about 6 a second here, the main thread always busy), still or not. Measured
  // on #68 after the stars stopped drawing and a Replay frame stopped touching the page: 6 of 27 tests
  // (a whole Trace, then every tab) still passed the default 30 s, so they get 60 s.
  timeout: 60_000,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npx tsx src/server.ts',
      cwd: '../apps/api',
      url: `${API_BASE_URL}/api/v1/health`,
      env: {
        PORT: String(API_PORT),
        CORS_ALLOWED_ORIGINS: `http://localhost:${WEB_PORT}`,
        // Explicit, so a NODE_ENV=production in the shell can't make the API refuse the fake.
        NODE_ENV: 'test',
        TRACE_SOURCE: 'fake',
        // MaxMind's test databases (made-up locations; apps/api/test-data/geolite2/README.md).
        GEOLITE2_CITY_PATH: GEOLITE_TEST_PATHS.cityPath,
        GEOLITE2_ASN_PATH: GEOLITE_TEST_PATHS.asnPath,
        LOG_LEVEL: 'warn',
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx ng serve --port ${WEB_PORT}`,
      cwd: '../apps/web',
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
