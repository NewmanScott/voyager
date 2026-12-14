import { ConfigError, loadConfig } from './config/config.js';
import { composeApp } from './compose.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      // No logger exists yet: it is configured from the config that just failed.
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const app = await composeApp(config);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      app.log.info({ signal }, 'shutting down');
      app.close().then(
        () => process.exit(0),
        (error: unknown) => {
          app.log.error({ err: error }, 'shutdown failed');
          process.exit(1);
        },
      );
    });
  }
  try {
    await app.listen({ host: '0.0.0.0', port: config.port });
  } catch (error) {
    app.log.fatal({ err: error }, 'startup failed');
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  // Only reached before composeApp has returned an app (and its logger).
  console.error(error);
  process.exit(1);
});
