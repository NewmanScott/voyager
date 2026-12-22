/**
 * `npm run e2e:live -- [--url <target>]` (#51): runs the live browser check, e2e/live.config.ts.
 * Playwright refuses options it does not know, so the Target travels as `LIVE_TARGET_URL`
 * (live-defaults.ts has the default, and the other variables).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { url: { type: 'string' } } });

// Playwright's CLI run by this Node with a fixed argument list: no shell (CODING_STANDARDS §4).
const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
const run = spawnSync(process.execPath, [cli, 'test', '-c', 'e2e/live.config.ts'], {
  stdio: 'inherit',
  env: values.url === undefined ? process.env : { ...process.env, LIVE_TARGET_URL: values.url },
});
process.exit(run.status ?? 1);
