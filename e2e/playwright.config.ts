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
  // One browser at a time. Each test draws the globe in software WebGL (SwiftShader). Since #77 the
  // globe draws only while something on it changes, which made two workers fast enough, but on CI two
  // globes at once (with GPU stalls in the log) left the #43 popup's anchor unattached for 15 s or more
  // in every run after #79 (#80). Locally nothing reproduced it. One worker keeps CI green while #80 is open.
  workers: 1,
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
