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
  // The live browser check (#51) has its own config, live.config.ts; its unit tests run under Vitest.
  testIgnore: 'live/**',
  outputDir: '../test-results',
  forbidOnly: !!process.env['CI'],
  // Two browsers at once, as Playwright would run on CI's four-core runner. Each test draws the globe in
  // software WebGL (SwiftShader), which once kept the main thread busy all the time (one worker and 60 s
  // a test on #68). Since #77 the globe draws only while something on it changes: 27 tests passed in
  // 1.9 min with two workers and the default 30 s, the longest in 12 s, and in 2.2 min with every page's
  // CPU slowed 2.5x (CI's tab clicks were 2.3x slower than this machine's), the longest in 13 s.
  workers: 2,
  retries: process.env['CI'] ? 1 : 0,
  // A test that passes only on its retry fails the run (#80): a flaky test is a bug, not noise.
  failOnFlakyTests: !!process.env['CI'],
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
        // A hostname Target is answered from the recorded zone, so no run makes a real DNS lookup.
        FAKE_DNS: 'true',
        // MaxMind's test databases (made-up locations; apps/api/test-data/geolite2/README.md).
        GEOLITE2_CITY_PATH: GEOLITE_TEST_PATHS.cityPath,
        GEOLITE2_ASN_PATH: GEOLITE_TEST_PATHS.asnPath,
        LOG_LEVEL: 'warn',
        // Every test traces from the one localhost Viewer, two workers at once, so the abuse limits of
        // security.md §7 (1 running, 3 a minute per IP) would refuse most of the run (#22). Refusals are
        // covered by the API and web unit tests, not here.
        LIMIT_TRACES_RUNNING_PER_IP: '1000',
        LIMIT_TRACES_PER_IP_PER_MINUTE: '1000',
        LIMIT_TRACES_PER_IP_PER_HOUR: '1000',
        LIMIT_TRACES_PER_HOUR: '1000',
        LIMIT_STREAMS_PER_IP: '1000',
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
