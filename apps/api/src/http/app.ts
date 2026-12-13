import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import type { HealthResponse } from '@voyager/contracts';
import type { Config } from '../config/config.js';
import { registerProblemHandlers } from './problem.js';

export const API_PREFIX = '/api/v1';

export async function buildApp(config: Config): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.logLevel },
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
