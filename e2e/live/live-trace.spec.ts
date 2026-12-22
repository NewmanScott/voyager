/**
 * The driver of the live browser check (#51): opens the live web app, traces one Target as a Viewer
 * would, and records what the page did. live-report.ts judges and prints it.
 */
import { expect, test, type Response } from '@playwright/test';
import { API_PREFIX, CreateTraceResponse, TRACES_ROUTE, tracePath } from '@voyager/contracts';
import {
  classifyHosts,
  formatLiveReport,
  liveFailures,
  readTraceSnapshot,
  summariseHops,
  type FinishedTrace,
} from './live-report';

/** The Target to trace; `npm run e2e:live -- --url <target>` sets it. */
const TARGET = process.env['LIVE_TARGET_URL'] ?? 'https://example.com';

/** The API the deployed web app was built against, from the `config.json` it served. */
async function apiBaseUrl(config: Response): Promise<string> {
  const json = (await config.json()) as { apiBaseUrl?: unknown };
  if (typeof json.apiBaseUrl !== 'string') throw new Error('config.json names no apiBaseUrl.');
  return json.apiBaseUrl.replace(/\/$/, '');
}

function isTraceCreation(response: Response): boolean {
  return response.request().method() === 'POST' && new URL(response.url()).pathname === `${API_PREFIX}${TRACES_ROUTE}`;
}

test('one Trace through the live web app reaches ready, with no console error and no third-party host', async ({ page }, testInfo) => {
  const web = testInfo.project.use.baseURL ?? '';
  const consoleErrors: string[] = [];
  const requested: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('request', (request) => requested.push(request.url()));
  page.on('websocket', (socket) => requested.push(socket.url()));

  const config = page.waitForResponse((response) => new URL(response.url()).pathname === '/config.json');
  await page.goto('/');
  const api = await apiBaseUrl(await config);

  // The button waits for the API to answer /health, which can take a minute on a cold start.
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled({ timeout: 2 * 60_000 });
  await page.getByLabel('Website URL').fill(TARGET);
  const creation = page.waitForResponse(isTraceCreation);
  await submit.click();
  const created = CreateTraceResponse.safeParse(await (await creation).json().catch(() => null));

  let trace: FinishedTrace = { finalPhase: null, hops: [] };
  if (created.success) {
    // Unfinished by the deadline is reported as such, not thrown, so the report still prints.
    await expect(page.getByTestId('phase-announcement'))
      .toHaveText(/Phase: (Ready|Failed)/, { timeout: 3 * 60_000 })
      .catch(() => undefined);
    // The page draws the Route from the event stream; the snapshot is the same Trace, whole (api.md).
    const snapshot = await page.request.get(`${api}${tracePath(created.data.traceId)}`);
    trace = readTraceSnapshot(await snapshot.json());
  }

  const hosts = classifyHosts(requested, [web, api]);
  const failures = liveFailures({ finalPhase: trace.finalPhase, consoleErrors, thirdPartyHosts: hosts.thirdParty });
  console.log(
    formatLiveReport({ web, target: TARGET, finalPhase: trace.finalPhase, hops: summariseHops(trace.hops), consoleErrors, hosts, failures }),
  );
  expect(failures).toEqual([]);
});
