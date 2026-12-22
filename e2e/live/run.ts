/**
 * `npm run e2e:live -- [--url <target>]` (#51): runs the live browser check, e2e/live.config.ts.
 * Playwright refuses options it does not know, so the Target travels as `LIVE_TARGET_URL`.
 * `LIVE_WEB_URL` in the environment points the check at another web deploy.
 */
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { url: { type: 'string', default: 'https://example.com' } } });

const run = spawnSync('npx', ['playwright', 'test', '-c', 'e2e/live.config.ts'], {
  stdio: 'inherit',
  // npx is npx.cmd on Windows, which only a shell can start.
  shell: process.platform === 'win32',
  env: { ...process.env, LIVE_TARGET_URL: values.url },
});
process.exit(run.status ?? 1);
