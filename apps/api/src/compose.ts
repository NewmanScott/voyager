import type { FastifyInstance } from 'fastify';
import type { Config } from './config/config.js';
import { createDns, type DnsClient } from './dns/dns.js';
import { GeoLiteUnavailable, noGeoLite, openGeoLite, type GeoDatabase } from './enrichment/enrichment.js';
import { buildApp } from './http/app.js';
import { TraceStore } from './store/store.js';
import { FakeTraceSource, loadRecording } from './trace-sources/fake-trace-source.js';
import { GlobalpingTraceSource } from './trace-sources/globalping-trace-source.js';
import type { TraceSource } from './trace-sources/trace-source.js';
import { Traces } from './traces/traces.js';
import { geoLiteViewerCountry, type ViewerCountryLookup } from './viewer/viewer.js';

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
  /** The Trace Source. Defaults to the one `TRACE_SOURCE` names. */
  traceSource?: TraceSource | undefined;
  /** The `fetch` the Globalping Trace Source calls. Defaults to the global one. */
  globalpingFetch?: typeof fetch;
  /** The Viewer's country from their IP. Defaults to GeoLite2 City. */
  viewerCountry?: ViewerCountryLookup;
}

/**
 * GeoLite2 City and ASN from the configured paths. In production a missing database stops the API
 * from starting; in development Enrichment goes on without it, and `missing` says why.
 */
async function geoLite(config: Config): Promise<{ geo: GeoDatabase; missing: GeoLiteUnavailable | null }> {
  try {
    return { geo: await openGeoLite(config.geolite), missing: null };
  } catch (error) {
    if (!(error instanceof GeoLiteUnavailable) || config.nodeEnv === 'production') throw error;
    return { geo: noGeoLite, missing: error };
  }
}

/** security.md §4: one DNS lookup may take at most 5 s. */
const DNS_TIMEOUT_MS = 5000;
/** How often expired Traces are dropped from memory. Reads check expiry themselves. */
const SWEEP_INTERVAL_MS = 60_000;
/** `TRACE_SOURCE=fake`: the pause between played-back Hops, so the hop list visibly fills in. */
const FAKE_HOP_DELAY_MS = 150;

/** The one Trace Source `TRACE_SOURCE` names. Never a fallback chain (ADR-0002). */
async function configuredTraceSource(config: Config, globalpingFetch?: typeof fetch): Promise<TraceSource> {
  switch (config.traceSource) {
    case 'globalping':
      return new GlobalpingTraceSource({ ...config.globalping, ...(globalpingFetch ? { fetch: globalpingFetch } : {}) });
    case 'fake':
      return new FakeTraceSource({ recording: await loadRecording('reachable'), hopDelayMs: FAKE_HOP_DELAY_MS });
  }
}

export async function composeApp(config: Config, options: ComposeOptions = {}): Promise<FastifyInstance> {
  const now = options.now ?? (() => new Date());
  const store = new TraceStore(now);
  const dns = createDns({
    ...(options.dnsClient ? { client: options.dnsClient } : {}),
    timeoutMs: DNS_TIMEOUT_MS,
    now: () => performance.now(),
  });
  const traceSource = options.traceSource ?? (await configuredTraceSource(config, options.globalpingFetch));
  const { geo, missing } = await geoLite(config);

  const app = await buildApp(config, {
    ...(options.logStream ? { logStream: options.logStream } : {}),
    ...(options.heartbeatMs !== undefined ? { heartbeatMs: options.heartbeatMs } : {}),
    viewerCountry: options.viewerCountry ?? geoLiteViewerCountry(geo),
    traces: (log) =>
      new Traces({
        store,
        dns,
        traceSource,
        geo,
        now,
        traceTimeoutMs: config.traceTimeoutMs,
        httpCheckTimeoutMs: config.httpCheckTimeoutMs,
        traceTtlMs: config.traceTtlMs,
        apiHostname: config.apiHostname,
        log,
      }),
  });

  if (missing !== null) {
    app.log.warn({ err: missing }, 'GeoLite2 databases not found: no Hop will be placed (every one is no-location)');
  }

  const sweep = setInterval(() => {
    store.sweep();
  }, SWEEP_INTERVAL_MS);
  sweep.unref();
  app.addHook('onClose', async () => {
    clearInterval(sweep);
  });
  return app;
}
