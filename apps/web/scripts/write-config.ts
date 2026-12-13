/**
 * Writes public/config.json from the build environment (API_BASE_URL), so that no
 * environment-specific URL is baked into the bundle. Fails the build if the value is unusable.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runtimeConfigFromEnv } from '../src/app/core/runtime-config';

const target = fileURLToPath(new URL('../public/config.json', import.meta.url));

try {
  const config = runtimeConfigFromEnv(process.env);
  writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`Wrote ${target}: apiBaseUrl=${config.apiBaseUrl}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
