import { z } from 'zod';
import {
  API_PREFIX,
  CreateTraceRequest,
  CreateTraceResponse,
  HEALTH_ROUTE,
  HealthResponse,
  Problem,
  PROBLEM_CONTENT_TYPE,
  Trace,
  TraceEvent,
  TRACES_ROUTE,
} from '@voyager/contracts';
import { TraceParams } from './traces.js';

/** Where the OpenAPI document is served (api.md): outside `API_PREFIX`, as it describes every version. */
export const API_DOCS_ROUTE = '/api/docs';

/** The contract schemas the document names, each generated from its Zod schema in `packages/contracts`. */
const COMPONENTS = {
  HealthResponse,
  CreateTraceRequest,
  CreateTraceResponse,
  Trace,
  TraceEvent,
  Problem,
};
type ComponentName = keyof typeof COMPONENTS;

/** Zod stamps each schema as a standalone document; inside an OpenAPI document none is. */
function embedded(schema: z.core.JSONSchema.BaseSchema): object {
  const inner = { ...schema };
  delete inner.$schema;
  delete inner.$id;
  return inner;
}

/**
 * Each component as JSON Schema 2020-12 (OpenAPI 3.1's dialect), one schema referring to another by
 * `$ref`. Zod's own `$schema` and `$id` are dropped: OpenAPI names a component by its key.
 */
function componentSchemas(): Record<ComponentName, object> {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(COMPONENTS)) registry.add(schema, { id });
  const { schemas } = z.toJSONSchema(registry, {
    uri: (id) => `#/components/schemas/${id}`,
    io: 'output',
    unrepresentable: 'throw',
  });
  return Object.fromEntries(
    Object.entries(schemas).map(([id, schema]) => [id, embedded(schema)]),
  ) as Record<ComponentName, object>;
}

const ref = (name: ComponentName) => ({ $ref: `#/components/schemas/${name}` });
const jsonContent = (name: ComponentName) => ({
  'application/json': { schema: ref(name) },
});

/** An error response: an RFC 9457 problem with a `code` (api.md §5). */
const problem = (description: string, headers?: object) => ({
  description,
  content: { [PROBLEM_CONTENT_TYPE]: { schema: ref('Problem') } },
  ...(headers ? { headers } : {}),
});

const RETRY_AFTER = {
  'Retry-After': {
    required: true,
    description: 'Seconds to wait before starting another Trace (security.md §7).',
    schema: { type: 'integer', minimum: 0 },
  },
};

const TRACE_NOT_FOUND = problem(
  '`TRACE_NOT_FOUND`: the Trace never existed, has expired or was cancelled.',
);

/** Any route can fail unexpectedly; the problem's `detail` then says nothing about internals. */
const INTERNAL = problem('`INTERNAL`: an unexpected server error.');

const TRACE_ID = {
  name: 'id',
  in: 'path',
  required: true,
  description: 'The `traceId` that `POST /traces` returned.',
  schema: embedded(z.toJSONSchema(TraceParams.shape.id, { unrepresentable: 'throw' })),
};

/** Every route under `API_PREFIX` (api.md §1). The test of this document fails if one is missing. */
function paths() {
  const traces = `${API_PREFIX}${TRACES_ROUTE}`;
  return {
    [`${API_PREFIX}${HEALTH_ROUTE}`]: {
      get: {
        summary: 'Is the API up?',
        description:
          'Reveals nothing about internals. The web app polls it while a sleeping API wakes up.',
        responses: {
          200: {
            description: 'The API is up; `version` is the deployed commit.',
            content: jsonContent('HealthResponse'),
          },
          500: INTERNAL,
        },
      },
    },
    [traces]: {
      post: {
        summary: 'Start a Trace',
        description:
          "Checks the URL and starts measuring the Route to it from a Probe in the Viewer's country. " +
          'Problems found after DNS (for example, every resolved IP is blocked) arrive as a `failed` event, not as an HTTP error.',
        requestBody: { required: true, content: jsonContent('CreateTraceRequest') },
        responses: {
          202: {
            description: 'The Trace has started. Follow `links.events` for its progress.',
            headers: {
              Location: {
                description: 'The Trace snapshot, `links.self`.',
                schema: { type: 'string' },
              },
            },
            content: jsonContent('CreateTraceResponse'),
          },
          400: problem(
            'A URL rule is broken (`INVALID_URL`, `UNSUPPORTED_SCHEME`, `PORT_NOT_ALLOWED`, `CREDENTIALS_NOT_ALLOWED`), or the body is malformed (`BAD_REQUEST`).',
          ),
          413: problem('`PAYLOAD_TOO_LARGE`: the body is over `BODY_LIMIT_BYTES`.'),
          415: problem('`UNSUPPORTED_MEDIA_TYPE`: the body is not JSON.'),
          422: problem('`BLOCKED_DESTINATION`: the URL is an IP literal that is not public.'),
          429: problem(
            'An abuse limit: `CONCURRENT_TRACE`, `RATE_LIMITED` or `CAPACITY_EXCEEDED`, checked in that order. A refused request does not count against any limit.',
            RETRY_AFTER,
          ),
          500: INTERNAL,
        },
      },
    },
    [`${traces}/{id}`]: {
      get: {
        summary: 'A Trace snapshot',
        parameters: [TRACE_ID],
        responses: {
          200: {
            description: 'The Trace as it is now.',
            content: jsonContent('Trace'),
          },
          404: TRACE_NOT_FOUND,
          500: INTERNAL,
        },
      },
      delete: {
        summary: 'Cancel a Trace',
        description:
          'Stops a running Trace quietly (no further event, its streams closed) and forgets it at once; ' +
          'on a finished one, deletes it early. Anyone holding the id may cancel it.',
        parameters: [TRACE_ID],
        responses: {
          204: { description: 'Cancelled, or deleted.' },
          404: TRACE_NOT_FOUND,
          500: INTERNAL,
        },
      },
    },
    [`${traces}/{id}/events`]: {
      get: {
        summary: "A Trace's progress, as server-sent events",
        description:
          'Replays every past event, then streams live ones, and closes after `completed` or `failed`. ' +
          'Each SSE message has `id: <sequence>` (send it back as `Last-Event-ID` to resume), `event: <name>` ' +
          'and `data: <JSON>`; the schema pairs each name with its data. A `: heartbeat` comment comes every 15 s.',
        parameters: [TRACE_ID],
        responses: {
          200: {
            description: 'The event stream.',
            content: { 'text/event-stream': { schema: ref('TraceEvent') } },
          },
          404: TRACE_NOT_FOUND,
          429: problem(
            '`RATE_LIMITED`: the caller already holds `LIMIT_STREAMS_PER_IP` open streams. No `Retry-After`: one may open as soon as one of its own closes.',
          ),
          500: INTERNAL,
        },
      },
    },
  };
}

/** The OpenAPI 3.1 document for the API at `version` (the deployed commit). */
export function openApiDocument(version: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Voyager API',
      version,
      description:
        'Measures the network Route from a Globalping Probe near the caller to a public website, then locates each Hop. ' +
        'Every Trace is held in memory for a few minutes only. Errors are RFC 9457 problems with a `code`.',
    },
    paths: paths(),
    components: { schemas: componentSchemas() },
  };
}
