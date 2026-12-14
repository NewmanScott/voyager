import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { API_PREFIX, HEALTH_ROUTE, type HealthResponse } from '@voyager/contracts';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Config } from '../config/config.js';
import { createDns, type DnsClient } from '../dns/dns.js';
import { TraceStore } from '../store/store.js';
import { Traces } from '../traces/traces.js';
import { registerProblemHandlers } from './problem.js';
import { traceRoutes } from './traces.js';

export interface BuildOptions {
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
const HEARTBEAT_MS = 15_000;
/** How often expired Traces are dropped from memory. Reads check expiry themselves. */
const SWEEP_INTERVAL_MS = 60_000;

/** Request log fields. The Viewer IP is left out on purpose (security.md §9). */
function serializeRequest(request: FastifyRequest) {
  return { method: request.method, url: request.url };
}

export async function buildApp(config: Config, options: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      serializers: { req: serializeRequest },
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
    // Count hops from the socket peer: Render's sidecar, Render internal, Cloudflare edge (spike 0001).
    trustProxy: (_address: string, hop: number) => hop < config.trustProxyHops,
    genReqId: () => randomUUID(),
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerProblemHandlers(app);

  await app.register(helmet);

  await app.register(cors, {
    origin: config.corsAllowedOrigins,
    methods: ['GET', 'POST', 'DELETE'],
    credentials: false,
  });

  const now = options.now ?? (() => new Date());
  const store = new TraceStore(now);
  const sweep = setInterval(() => {
    store.sweep();
  }, SWEEP_INTERVAL_MS);
  sweep.unref();
  app.addHook('onClose', async () => {
    clearInterval(sweep);
  });
  const traces = new Traces({
    store,
    dns: createDns({
      ...(options.dnsClient ? { client: options.dnsClient } : {}),
      timeoutMs: DNS_TIMEOUT_MS,
      now: () => performance.now(),
    }),
    now,
    traceTimeoutMs: config.traceTimeoutMs,
    traceTtlMs: config.traceTtlMs,
    log: app.log,
  });

  await app.register(
    async (api) => {
      api.get(HEALTH_ROUTE, async (): Promise<HealthResponse> => ({
        status: 'ok',
        version: config.version,
      }));
      await api.register(traceRoutes, { traces, heartbeatMs: options.heartbeatMs ?? HEARTBEAT_MS });
    },
    { prefix: API_PREFIX },
  );

  return app;
}
