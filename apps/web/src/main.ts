import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';
import { RUNTIME_CONFIG, parseRuntimeConfig } from './app/core/runtime-config';

async function start(): Promise<void> {
  const response = await fetch('config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`config.json: HTTP ${response.status}`);
  const runtimeConfig = parseRuntimeConfig(await response.json());

  await bootstrapApplication(App, {
    providers: [...appConfig.providers, { provide: RUNTIME_CONFIG, useValue: runtimeConfig }],
  });
}

start().catch((error: unknown) => {
  console.error(error);
  document.body.textContent = 'Voyager could not start. Please reload the page.';
});
