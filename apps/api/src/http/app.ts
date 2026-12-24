import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { API_PREFIX, HEALTH_ROUTE, type HealthResponse } from '@voyager/contracts';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { Config } from '../config/config.js';
import type { Limits } from '../limits/limits.js';
import type { Traces } from '../traces/traces.js';
import { createViewerHash, type ViewerCountryLookup } from '../viewer/viewer.js';
import { API_DOCS_ROUTE, openApiDocument } from './openapi.js';
import { registerProblemHandlers } from './problem.js';
import { traceRoutes } from './traces.js';

export interface BuildOptions {
  /** Where pino writes its JSON lines. Defaults to stdout. */
  logStream?: { write(line: string): void };
  /** Builds the Traces the routes serve, given the app's logger (wired in `compose.ts`). */
  traces: (log: FastifyBaseLogger) => Traces;
  /** Gap between SSE heartbeats. Defaults to 15 s (api.md). */
  heartbeatMs?: number;
  /** The Viewer's country from their IP (wired in `compose.ts`). */
  viewerCountry: ViewerCountryLookup;
  /** The abuse limits each Viewer IP is held to (security.md §7, wired in `compose.ts`). */
  limits: Limits;
}

const HEARTBEAT_MS = 15_000;

/** Request log fields. The Viewer IP is left out on purpose (security.md §9). */
function serializeRequest(request: FastifyRequest) {
  return { method: request.method, url: request.url };
}

export async function buildApp(config: Config, options: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      serializers: { req: serializeRequest },
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
    // Count hops from the socket peer: Render's sidecar, Render internal, Cloudflare edge (spike 0001).
    trustProxy: (_address: string, hop: number) => hop < config.trustProxyHops,
    genReqId: () => randomUUID(),
    // Larger request bodies are refused with 413 PAYLOAD_TOO_LARGE before they are parsed (security.md §7).
    bodyLimit: config.bodyLimitBytes,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerProblemHandlers(app);

  await app.register(helmet);

  await app.register(cors, {
    origin: config.corsAllowedOrigins,
    methods: ['GET', 'POST', 'DELETE'],
    // Not CORS-safelisted: without this the web app cannot read a refusal's wait.
    exposedHeaders: ['Retry-After'],
    credentials: false,
  });

  const traces = options.traces(app.log);

  const docs = openApiDocument(config.version);
  app.get(API_DOCS_ROUTE, async () => docs);

  await app.register(
    async (api) => {
      api.get(HEALTH_ROUTE, async (): Promise<HealthResponse> => ({
        status: 'ok',
        version: config.version,
      }));
      await api.register(traceRoutes, {
        traces,
        heartbeatMs: options.heartbeatMs ?? HEARTBEAT_MS,
        viewerCountry: options.viewerCountry,
        limits: options.limits,
        viewerHash: createViewerHash(),
      });
    },
    { prefix: API_PREFIX },
  );

  return app;
}
