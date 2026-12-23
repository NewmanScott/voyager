import type { FastifyInstance } from 'fastify';
import type { Config } from './config/config.js';
import { createDns, type DnsClient } from './dns/dns.js';
import { FAKE_DNS_ZONE, fakeDnsClient } from './dns/fake-dns-client.js';
import {
  createIpmap,
  GeoLiteUnavailable,
  loadCountryEdges,
  noGeoLite,
  noIpmap,
  openGeoLite,
  type GeoDatabase,
  type Ipmap,
} from './enrichment/enrichment.js';
import { loadIpmapRecording, recordedIpmapFetch } from './enrichment/fake-ipmap.js';
import { buildApp } from './http/app.js';
import { Limits } from './limits/limits.js';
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
  /** A DNS client per lookup. Defaults to the recorded zone with `FAKE_DNS=true`, else the system resolver (`node:dns`). */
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
  /** RIPE IPmap. Defaults to the one `IPMAP_ENABLED` and `TRACE_SOURCE` call for. */
  ipmap?: Ipmap;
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

const IPMAP_API_URL = 'https://ipmap-api.ripe.net/v1';
/** Each attempt at an IPmap request may take this long (#41); past it, that attempt has failed. */
const IPMAP_TIMEOUT_MS = 2000;
/** The pause before the one retry of an IPmap request that failed in a way that looks transient (#104). */
const IPMAP_RETRY_DELAY_MS = 250;
/** How many addresses' IPmap answers are remembered. About 100 bytes each: a few MB at most. */
const IPMAP_CACHE_SIZE = 20_000;

/**
 * RIPE IPmap, unless `IPMAP_ENABLED=false`. With the fake Trace Source it answers from recorded
 * responses instead: a played-back Route's addresses are never sent anywhere.
 */
async function configuredIpmap(config: Config): Promise<Ipmap> {
  if (!config.ipmap.enabled) return noIpmap;
  const fetch = config.traceSource === 'fake' ? recordedIpmapFetch(await loadIpmapRecording('recordings')) : globalThis.fetch;
  return createIpmap({ fetch, apiUrl: IPMAP_API_URL, timeoutMs: IPMAP_TIMEOUT_MS, retryDelayMs: IPMAP_RETRY_DELAY_MS, cacheSize: IPMAP_CACHE_SIZE });
}

/** The one Trace Source `TRACE_SOURCE` names. Never a fallback chain (ADR-0002). */
async function configuredTraceSource(config: Config, globalpingFetch?: typeof fetch): Promise<TraceSource> {
  switch (config.traceSource) {
    case 'globalping':
      return new GlobalpingTraceSource({ ...config.globalping, ...(globalpingFetch ? { fetch: globalpingFetch } : {}) });
    case 'fake':
      return new FakeTraceSource({ recording: await loadRecording(config.fakeRecording), hopDelayMs: FAKE_HOP_DELAY_MS });
  }
}

export async function composeApp(config: Config, options: ComposeOptions = {}): Promise<FastifyInstance> {
  const now = options.now ?? (() => new Date());
  const store = new TraceStore(now, config.traceStoreCapacity);
  const limits = new Limits({ ...config.limits, traceTimeoutMs: config.traceTimeoutMs }, now);
  const dnsClient = options.dnsClient ?? (config.fakeDns ? () => fakeDnsClient(FAKE_DNS_ZONE) : undefined);
  const dns = createDns({
    ...(dnsClient ? { client: dnsClient } : {}),
    timeoutMs: DNS_TIMEOUT_MS,
    now: () => performance.now(),
  });
  const traceSource = options.traceSource ?? (await configuredTraceSource(config, options.globalpingFetch));
  const { geo, missing } = await geoLite(config);
  const ipmap = options.ipmap ?? (await configuredIpmap(config));
  const countries = await loadCountryEdges();

  const app = await buildApp(config, {
    ...(options.logStream ? { logStream: options.logStream } : {}),
    ...(options.heartbeatMs !== undefined ? { heartbeatMs: options.heartbeatMs } : {}),
    viewerCountry: options.viewerCountry ?? geoLiteViewerCountry(geo),
    limits,
    traces: (log) =>
      new Traces({
        store,
        dns,
        traceSource,
        geo,
        countries,
        ipmap,
        now,
        traceTimeoutMs: config.traceTimeoutMs,
        httpCheckTimeoutMs: config.httpCheckTimeoutMs,
        delegationPathTimeoutMs: config.delegationPathTimeoutMs,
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
