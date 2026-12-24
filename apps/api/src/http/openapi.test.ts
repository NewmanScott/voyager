import { afterEach, describe, expect, it } from 'vitest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config/config.js';
import { composeApp } from '../compose.js';
import { fakeDnsClient } from '../dns/fake-dns-client.js';
import { GEOLITE_TEST_PATHS } from '../enrichment/fake-geolite.js';
import { FakeTraceSource, loadRecording } from '../trace-sources/fake-trace-source.js';

const config: Config = {
  nodeEnv: 'test',
  port: 0,
  corsAllowedOrigins: ['https://voyager-web.onrender.com'],
  trustProxyHops: 3,
  logLevel: 'silent',
  version: '0123abcd',
  traceTimeoutMs: 60_000,
  httpCheckTimeoutMs: 10_000,
  delegationPathTimeoutMs: 20_000,
  traceTtlMs: 600_000,
  apiHostname: 'voyager-api.example.net',
  traceSource: 'fake',
  fakeRecording: 'reachable',
  fakeDns: false,
  globalping: {
    apiUrl: 'https://globalping.test/v1',
    token: null,
    defaultProbeLocation: 'Virginia+US',
  },
  geolite: GEOLITE_TEST_PATHS,
  ipmap: { enabled: false },
  limits: {
    runningPerIp: 1,
    perIpPerMinute: 3,
    perIpPerHour: 20,
    perHour: 200,
    streamsPerIp: 3,
  },
  bodyLimitBytes: 4096,
  traceStoreCapacity: 500,
};

interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/**
 * Every `METHOD /path` the app answers under `API_PREFIX`, from Fastify's route tree
 * (`printRoutes({ commonPrefix: false })`: each level indented 4 more, its path added to its parent's).
 * `HEAD` is left out: Fastify adds it to every `GET`. Paths are in OpenAPI form (`{id}`, not `:id`).
 */
function registeredOperations(app: FastifyInstance): string[] {
  const parents: string[] = [];
  const operations: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const match = /^(\s*)[├└]── (\S+) \(([^)]+)\)/.exec(line.replaceAll('│', ' '));
    if (!match) continue;
    const [, indent = '', segment = '', methods = ''] = match;
    const depth = indent.length / 4;
    const path = (parents[depth - 1] ?? '') + segment;
    parents[depth] = path;
    for (const method of methods.split(', ')) {
      if (method !== 'HEAD') operations.push(`${method} ${path.replaceAll(/:(\w+)/g, '{$1}')}`);
    }
  }
  return operations.filter((operation) => operation.split(' ')[1]?.startsWith('/api/v1/')).sort();
}

function documentedOperations(doc: OpenApiDocument): string[] {
  return Object.entries(doc.paths)
    .flatMap(([path, item]) => Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`))
    .sort();
}

/**
 * Checks `body` against the schema the document gives `METHOD path`'s `status` response, the way an
 * OpenAPI client would: by resolving the `$ref` inside the served document, never the Zod schema.
 */
function checkResponse(doc: OpenApiDocument, operation: string, status: number, body: unknown) {
  const [method = '', path = ''] = operation.split(' ');
  const response = (
    doc.paths[path]?.[method.toLowerCase()] as {
      responses: Record<string, { content: Record<string, { schema: unknown }> }>;
    }
  ).responses[String(status)];
  const [content] = Object.values(response?.content ?? {});
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats.default(ajv);
  ajv.addSchema({ ...doc, $id: 'voyager-openapi' });
  const validate = ajv.compile({
    $ref: `voyager-openapi${(content?.schema as { $ref: string }).$ref}`,
  });
  return { valid: validate(body), errors: validate.errors };
}

/** The SSE messages of an event stream body, as `{ event, data }`. */
function sseEvents(body: string) {
  return body
    .split('\n\n')
    .map((block) =>
      Object.fromEntries(
        block
          .split('\n')
          .filter((l) => !l.startsWith(':'))
          .map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]),
      ),
    )
    .filter((fields): fields is { event: string; data: string } => 'event' in fields)
    .map(({ event, data }) => ({ event, data: JSON.parse(data) as unknown }));
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /api/docs (api.md)', () => {
  it('serves an OpenAPI 3.1 document for the API, versioned with the deployed commit', async () => {
    app = await composeApp(config);
    const res = await app.inject({ method: 'GET', url: '/api/docs' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const doc = res.json<OpenApiDocument>();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info).toMatchObject({
      title: 'Voyager API',
      version: '0123abcd',
    });
  });

  it('documents every route the API answers, and no other: a new route fails here until it is documented', async () => {
    app = await composeApp(config);
    const doc = (await app.inject({ method: 'GET', url: '/api/docs' })).json<OpenApiDocument>();

    expect(registeredOperations(app)).toEqual([
      'DELETE /api/v1/traces/{id}',
      'GET /api/v1/health',
      'GET /api/v1/traces/{id}',
      'GET /api/v1/traces/{id}/events',
      'POST /api/v1/traces',
    ]);
    expect(documentedOperations(doc)).toEqual(registeredOperations(app));
  });

  it("describes the API's real responses: each one validates against the schema its operation names", async () => {
    app = await composeApp(
      { ...config, fakeDns: true },
      {
        dnsClient: () =>
          fakeDnsClient({
            'example.com': { A: [{ address: '93.184.215.14', ttl: 300 }] },
          }),
        traceSource: new FakeTraceSource({
          recording: await loadRecording('reachable'),
          hopDelayMs: 0,
        }),
      },
    );
    const doc = (await app.inject({ method: 'GET', url: '/api/docs' })).json<OpenApiDocument>();

    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(checkResponse(doc, 'GET /api/v1/health', 200, health.json())).toMatchObject({
      valid: true,
    });

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/traces',
      payload: { url: 'https://example.com' },
    });
    expect(created.statusCode).toBe(202);
    expect(checkResponse(doc, 'POST /api/v1/traces', 202, created.json())).toMatchObject({
      valid: true,
    });
    const { traceId } = created.json<{ traceId: string }>();

    const events = sseEvents(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/traces/${traceId}/events`,
        })
      ).body,
    );
    expect(events.at(-1)?.event).toBe('completed');
    for (const event of events) {
      expect(checkResponse(doc, 'GET /api/v1/traces/{id}/events', 200, event)).toMatchObject({
        valid: true,
      });
    }

    const trace = await app.inject({
      method: 'GET',
      url: `/api/v1/traces/${traceId}`,
    });
    expect(checkResponse(doc, 'GET /api/v1/traces/{id}', 200, trace.json())).toMatchObject({
      valid: true,
    });

    const refused = await app.inject({
      method: 'POST',
      url: '/api/v1/traces',
      payload: { url: 'ftp://example.com' },
    });
    expect(refused.statusCode).toBe(400);
    expect(checkResponse(doc, 'POST /api/v1/traces', 400, refused.json())).toMatchObject({
      valid: true,
    });

    const missing = await app.inject({
      method: 'GET',
      url: `/api/v1/traces/${traceId}x`,
    });
    expect(checkResponse(doc, 'GET /api/v1/traces/{id}', 404, missing.json())).toMatchObject({
      valid: true,
    });

    // The schemas are not loose: a body that breaks the contract fails.
    expect(checkResponse(doc, 'GET /api/v1/health', 200, { status: 'down' })).toMatchObject({
      valid: false,
    });
  });
});
