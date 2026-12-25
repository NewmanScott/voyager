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
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Limits, Refusal } from '../limits/limits.js';
import type { StoredEvent, Traces } from '../traces/traces.js';
import { findViewerCountry, type ViewerCountryLookup, type ViewerHash } from '../viewer/viewer.js';
import { problem, sendProblem } from './problem.js';

export interface TraceRoutesOptions {
  traces: Traces;
  /** Gap between `: heartbeat` comments on an idle stream (api.md: 15 s). */
  heartbeatMs: number;
  /** The Viewer's country from their IP, for choosing the Probe (ADR-0003). */
  viewerCountry: ViewerCountryLookup;
  /** The abuse limits each Viewer IP is held to (security.md §7). */
  limits: Limits;
  /** How a Viewer appears in the logs, in place of their IP (security.md §9). */
  viewerHash: ViewerHash;
}

/** Headers of the spike-0001 setup that streamed unbuffered through Render's proxy. */
const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
  connection: 'keep-alive',
};

/** The `:id` path parameter; openapi.ts documents it from this schema. */
export const TraceParams = z.object({ id: z.string() });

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

const REFUSAL_DETAILS: Record<Refusal['code'], string> = {
  CONCURRENT_TRACE: 'You already have a Trace running. Wait for it to finish, or cancel it.',
  RATE_LIMITED: 'You have started too many Traces. Wait a little before starting another.',
  CAPACITY_EXCEEDED: 'Voyager is tracing as much as it can. Try again shortly.',
};

/** `POST`, `GET` and `DELETE /traces/:id`, and `GET /traces/:id/events` (api.md §1). */
export const traceRoutes: FastifyPluginAsyncZod<TraceRoutesOptions> = async (
  api,
  { traces, heartbeatMs, viewerCountry, limits, viewerHash },
) => {
  /** Each Trace's open streams, by how to end them: on shutdown, or when the Trace is cancelled. */
  const openStreams = new Map<string, Set<() => void>>();
  const closeStreams = (traceId: string) => {
    for (const close of openStreams.get(traceId) ?? []) close();
  };
  api.addHook('preClose', async () => {
    for (const traceId of [...openStreams.keys()]) closeStreams(traceId);
    await traces.close();
  });

  /** A 429, logged with the Viewer's hash and never their IP. Without `retryAfterSeconds`, no Retry-After. */
  const refuse = (request: FastifyRequest, reply: FastifyReply, code: Refusal['code'], retryAfterSeconds?: number) => {
    request.log.info({ viewer: viewerHash(request.ip), code }, 'Trace refused');
    if (retryAfterSeconds !== undefined) reply.header('retry-after', String(retryAfterSeconds));
    return sendProblem(reply, problem(code, REFUSAL_DETAILS[code]));
  };

  api.post(
    TRACES_ROUTE,
    { schema: { body: CreateTraceRequest } },
    async (request, reply) => {
      // `request.ip` counts TRUST_PROXY_HOPS back from the socket peer; client-sent country
      // headers are never read (security.md §7).
      const { ip } = request;
      const refusal = limits.refusal(ip);
      if (refusal) return refuse(request, reply, refusal.code, refusal.retryAfterSeconds);

      const country = findViewerCountry(viewerCountry, ip);
      const created = traces.create(request.body.url, { country, acquireSlot: () => limits.acquire(ip) });
      if (!created.ok) {
        if (created.code === 'CAPACITY_EXCEEDED') return refuse(request, reply, created.code, created.retryAfterSeconds);
        return sendProblem(reply, problem(created.code, created.message));
      }
      const { trace } = created;
      // The Viewer's country only chooses the Probe: it is never logged (#86, security.md §9).
      request.log.info({ traceId: trace.id, hostname: trace.target.hostname, viewer: viewerHash(ip) }, 'Trace started');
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

  api.delete(`${TRACES_ROUTE}/:id`, { schema: { params: TraceParams } }, async (request, reply) => {
    // Anyone holding the id may cancel: the id is unguessable, and there is no IP check (#22).
    const { id } = request.params;
    if (!traces.cancel(id)) return sendProblem(reply, notFound());
    closeStreams(id);
    request.log.info({ traceId: id }, 'Trace cancelled');
    return reply.code(204).send();
  });

  api.get(`${TRACES_ROUTE}/:id/events`, { schema: { params: TraceParams } }, async (request, reply) => {
    const { id } = request.params;
    if (!traces.get(id)) return sendProblem(reply, notFound());
    const closeStreamSlot = limits.openStream(request.ip);
    if (!closeStreamSlot) return refuse(request, reply, 'RATE_LIMITED');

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
    const streams = openStreams.get(id) ?? new Set();
    openStreams.set(id, streams);
    streams.add(close);
    cleanups.push(
      () => {
        clearInterval(heartbeat);
      },
      () => {
        streams.delete(close);
        if (streams.size === 0) openStreams.delete(id);
      },
      closeStreamSlot,
    );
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
