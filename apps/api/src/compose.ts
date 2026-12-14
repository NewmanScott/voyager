import type { FastifyInstance } from 'fastify';
import type { Config } from './config/config.js';
import { createDns, type DnsClient } from './dns/dns.js';
import { buildApp } from './http/app.js';
import { TraceStore } from './store/store.js';
import { Traces } from './traces/traces.js';

/**
 * The composition root: the only module allowed to import every other one, to wire them
 * (architecture.md §3.1). Builds dns, store and traces, then hands `Traces` to the HTTP app.
 */
export interface ComposeOptions {
  /** Where pino writes its JSON lines. Defaults to stdout. */
  logStream?: { write(line: string): void };
  /** A DNS client per lookup. Defaults to the system resolver (`node:dns`). */
  dnsClient?: () => DnsClient;
  /** The wall clock. Defaults to `new Date()`. */
  now?: () => Date;
  /** Gap between SSE heartbeats. Defaults to 15 s (api.md). */
  heartbeatMs?: number;
}

/** security.md §4: one DNS lookup may take at most 5 s. */
const DNS_TIMEOUT_MS = 5000;
/** How often expired Traces are dropped from memory. Reads check expiry themselves. */
const SWEEP_INTERVAL_MS = 60_000;

export async function composeApp(config: Config, options: ComposeOptions = {}): Promise<FastifyInstance> {
  const now = options.now ?? (() => new Date());
  const store = new TraceStore(now);
  const dns = createDns({
    ...(options.dnsClient ? { client: options.dnsClient } : {}),
    timeoutMs: DNS_TIMEOUT_MS,
    now: () => performance.now(),
  });

  const app = await buildApp(config, {
    ...(options.logStream ? { logStream: options.logStream } : {}),
    ...(options.heartbeatMs !== undefined ? { heartbeatMs: options.heartbeatMs } : {}),
    traces: (log) =>
      new Traces({
        store,
        dns,
        now,
        traceTimeoutMs: config.traceTimeoutMs,
        traceTtlMs: config.traceTtlMs,
        apiHostname: config.apiHostname,
        log,
      }),
  });

  const sweep = setInterval(() => {
    store.sweep();
  }, SWEEP_INTERVAL_MS);
  sweep.unref();
  app.addHook('onClose', async () => {
    clearInterval(sweep);
  });
  return app;
}
