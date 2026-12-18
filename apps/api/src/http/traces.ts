import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CreateTraceRequest,
  CreateTraceResponse,
  TERMINAL_EVENT_NAMES,
  TRACES_ROUTE,
  traceEventsPath,
  tracePath,
  type Trace,
} from '@voyager/contracts';
import type { StoredEvent, Traces } from '../traces/traces.js';
import { findViewerCountry, type ViewerCountryLookup } from '../viewer/viewer.js';
import { problem, sendProblem } from './problem.js';

export interface TraceRoutesOptions {
  traces: Traces;
  /** Gap between `: heartbeat` comments on an idle stream (api.md: 15 s). */
  heartbeatMs: number;
  /** The Viewer's country from their IP, for choosing the Probe (ADR-0003). */
  viewerCountry: ViewerCountryLookup;
}

/** Headers of the spike-0001 setup that streamed unbuffered through Render's proxy. */
const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
  connection: 'keep-alive',
};

const TraceParams = z.object({ id: z.string() });

const notFound = () =>
  problem('TRACE_NOT_FOUND', 'This Trace does not exist or has expired. Start a new one.');

/** `Last-Event-ID` → the last event the client has seen; anything unusable means "none". */
function lastEventId(header: string | string[] | undefined): number {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && /^\d{1,9}$/.test(value) ? Number(value) : 0;
}

function formatEvent({ id, event }: StoredEvent): string {
  return `id: ${id}\nevent: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

/** `POST /traces`, `GET /traces/:id` and `GET /traces/:id/events` (api.md §1). */
export const traceRoutes: FastifyPluginAsyncZod<TraceRoutesOptions> = async (api, { traces, heartbeatMs, viewerCountry }) => {
  /** Ends each open stream when the API shuts down, so closing the server doesn't wait on them. */
  const openStreams = new Set<() => void>();
  api.addHook('preClose', async () => {
    for (const close of openStreams) close();
    await traces.close();
  });

  api.post(
    TRACES_ROUTE,
    { schema: { body: CreateTraceRequest } },
    async (request, reply) => {
      // `request.ip` counts TRUST_PROXY_HOPS back from the socket peer; client-sent country
      // headers are never read (security.md §7).
      const country = findViewerCountry(viewerCountry, request.ip);
      const created = traces.create(request.body.url, { country });
      if (!created.ok) return sendProblem(reply, problem(created.code, created.message));
      const { trace } = created;
      // The Viewer's country only chooses the Probe: it is never logged (#86, security.md §9).
      request.log.info({ traceId: trace.id, hostname: trace.target.hostname }, 'Trace started');
      const body: CreateTraceResponse = {
        traceId: trace.id,
        phase: trace.phase,
        links: { self: tracePath(trace.id), events: traceEventsPath(trace.id) },
      };
      return reply.code(202).header('location', body.links.self).send(body);
    },
  );

  api.get(`${TRACES_ROUTE}/:id`, { schema: { params: TraceParams } }, async (request, reply) => {
    const trace: Trace | undefined = traces.get(request.params.id);
    return trace ? reply.send(trace) : sendProblem(reply, notFound());
  });

  api.get(`${TRACES_ROUTE}/:id/events`, { schema: { params: TraceParams } }, async (request, reply) => {
    const { id } = request.params;
    if (!traces.get(id)) return sendProblem(reply, notFound());

    reply.hijack();
    const raw: ServerResponse = reply.raw;
    // Hijacking skips Fastify's header handling: carry over CORS and Helmet's headers by hand.
    const headers: OutgoingHttpHeaders = { ...SSE_HEADERS };
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined && !(name in headers)) headers[name] = value;
    }
    raw.writeHead(200, headers);

    const connection = { closed: false };
    const cleanups: (() => void)[] = [];
    const close = () => {
      if (connection.closed) return;
      connection.closed = true;
      for (const cleanup of cleanups) cleanup();
      raw.end();
    };
    const heartbeat = setInterval(() => raw.write(': heartbeat\n\n'), heartbeatMs);
    cleanups.push(
      () => {
        clearInterval(heartbeat);
      },
      () => openStreams.delete(close),
    );
    openStreams.add(close);
    raw.on('close', close);

    const unsubscribe = traces.subscribe(id, lastEventId(request.headers['last-event-id']), (stored) => {
      if (connection.closed) return;
      raw.write(formatEvent(stored));
      if (TERMINAL_EVENT_NAMES.includes(stored.event.event)) close();
    });
    if (!unsubscribe) {
      // The Trace expired between the check above and now.
      close();
    } else if (connection.closed) {
      // The replay already reached `completed` or `failed`.
      unsubscribe();
    } else {
      cleanups.push(unsubscribe);
    }
    return reply;
  });
};
