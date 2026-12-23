/**
 * The driver of the live browser check (#51): opens the live web app, traces one Target as a Viewer
 * would, and records what the page did. live-report.ts judges and prints it.
 */
import { expect, test, type Response } from '@playwright/test';
import { API_PREFIX, CreateTraceResponse, TRACES_ROUTE, tracePath } from '@voyager/contracts';
import { z } from 'zod';
import { LIVE_API_URL, LIVE_TARGET_URL } from './live-defaults';
import {
  classifyHosts,
  formatLiveReport,
  liveFailures,
  readTraceSnapshot,
  summariseHops,
  type TraceOutcome,
} from './live-report';

/** The web app's `config.json`: only the field this check reads. */
const ServedConfig = z.object({ apiBaseUrl: z.url() });

/**
 * The API the deployed web app was built against, from the `config.json` it served. The snapshot is
 * read from it, but it is not trusted as ours: only LIVE_API_URL is.
 */
async function apiBaseUrl(config: Response): Promise<string> {
  const parsed = ServedConfig.safeParse(await config.json().catch(() => null));
  if (!parsed.success) throw new Error('config.json names no apiBaseUrl.');
  return parsed.data.apiBaseUrl.replace(/\/$/, '');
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

  // The button waits for the API to answer /health, which can take a minute on a cold start. Each wait
  // below has its own limit, together well inside the test's (live.config.ts), so the report prints.
  const submit = page.getByRole('button', { name: 'Trace route' });
  await expect(submit).toBeEnabled({ timeout: 2 * 60_000 });
  await page.getByLabel('Website URL').fill(LIVE_TARGET_URL);
  const creation = page.waitForResponse(isTraceCreation, { timeout: 30_000 }).catch(() => null);
  await submit.click();
  const creationResponse = await creation;
  const created = CreateTraceResponse.safeParse(await creationResponse?.json().catch(() => null));

  let trace: TraceOutcome = { finalPhase: null, hops: [], warnings: [] };
  if (created.success) {
    // Unfinished by the deadline is reported as such, not thrown.
    await expect(page.getByTestId('phase-announcement'))
      .toHaveText(/Phase: (Ready|Failed)/, { timeout: 3 * 60_000 })
      .catch(() => undefined);
    // The page draws the Route from the event stream; the snapshot is the same Trace, whole (api.md).
    const snapshot = await page.request.get(`${api}${tracePath(created.data.traceId)}`);
    trace = readTraceSnapshot(await snapshot.json());
  }

  const hosts = classifyHosts(requested, [web, LIVE_API_URL]);
  const failures = liveFailures({
    created: created.success,
    finalPhase: trace.finalPhase,
    consoleErrors,
    thirdPartyHosts: hosts.thirdParty,
  });
  console.log(
    formatLiveReport({
      web,
      target: LIVE_TARGET_URL,
      finalPhase: trace.finalPhase,
      hops: summariseHops(trace.hops),
      consoleErrors,
      warnings: trace.warnings,
      hosts,
      failures,
    }),
  );
  expect(failures).toEqual([]);
});
