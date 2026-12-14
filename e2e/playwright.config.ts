import { defineConfig, devices } from '@playwright/test';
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
        TRACE_SOURCE: 'fake',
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
