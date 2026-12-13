import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import type { HealthResponse } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import { registerProblemHandlers } from './problem.js';

export const API_PREFIX = '/api/v1';

export interface BuildOptions {
  /** Where pino writes its JSON lines. Defaults to stdout. */
  logStream?: { write(line: string): void };
}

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

  registerProblemHandlers(app);

  await app.register(helmet);

  await app.register(cors, {
    origin: config.corsAllowedOrigins,
    methods: ['GET', 'POST', 'DELETE'],
    credentials: false,
  });

  await app.register(
    async (api) => {
      api.get('/health', async (): Promise<HealthResponse> => ({
        status: 'ok',
        version: config.version,
      }));
    },
    { prefix: API_PREFIX },
  );

  return app;
}
