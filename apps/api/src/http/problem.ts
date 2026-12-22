import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { PROBLEM_CONTENT_TYPE, type Problem, type ProblemCode } from '@voyager/contracts';

const TITLES: Record<ProblemCode, string> = {
  INVALID_URL: 'Invalid URL',
  UNSUPPORTED_SCHEME: 'Unsupported scheme',
  PORT_NOT_ALLOWED: 'Port not allowed',
  CREDENTIALS_NOT_ALLOWED: 'Credentials not allowed',
  BLOCKED_DESTINATION: 'Blocked destination',
  TRACE_NOT_FOUND: 'Trace not found',
  RATE_LIMITED: 'Too many Traces',
  CONCURRENT_TRACE: 'Trace already running',
  CAPACITY_EXCEEDED: 'Voyager is at capacity',
  BAD_REQUEST: 'Bad request',
  NOT_FOUND: 'Not found',
  PAYLOAD_TOO_LARGE: 'Payload too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  CLIENT_ERROR: 'Client error',
  INTERNAL: 'Internal error',
};

/**
 * The HTTP status of each code (api.md §5). A URL rule is a 400; a blocked IP literal is found
 * before any DNS, so it is a 422. `CLIENT_ERROR` stands for any other 4xx and keeps the framework's status.
 */
const STATUSES: Record<ProblemCode, number> = {
  INVALID_URL: 400,
  UNSUPPORTED_SCHEME: 400,
  PORT_NOT_ALLOWED: 400,
  CREDENTIALS_NOT_ALLOWED: 400,
  BLOCKED_DESTINATION: 422,
  TRACE_NOT_FOUND: 404,
  RATE_LIMITED: 429,
  CONCURRENT_TRACE: 429,
  CAPACITY_EXCEEDED: 429,
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  CLIENT_ERROR: 400,
  INTERNAL: 500,
};

/** Framework client errors with a code of their own. Any other 4xx keeps its status as `CLIENT_ERROR`. */
const CLIENT_ERRORS: Partial<Record<number, { code: ProblemCode; detail: string }>> = {
  400: { code: 'BAD_REQUEST', detail: 'The request is malformed.' },
  404: { code: 'NOT_FOUND', detail: 'The requested resource does not exist.' },
  413: { code: 'PAYLOAD_TOO_LARGE', detail: 'The request body is too large.' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', detail: 'The request content type is not supported.' },
};

/** The problem body for `code`, with that code's status unless `status` overrides it (only `CLIENT_ERROR` does). */
export function problem(code: ProblemCode, detail?: string, status: number = STATUSES[code]): Problem {
  return {
    type: `https://voyager/errors/${code.toLowerCase().replaceAll('_', '-')}`,
    title: TITLES[code],
    status,
    code,
    ...(detail === undefined ? {} : { detail }),
  };
}

export function sendProblem(reply: FastifyReply, body: Problem): FastifyReply {
  return reply.code(body.status).type(PROBLEM_CONTENT_TYPE).send(body);
}

/**
 * Every error leaves the API as `application/problem+json` (RFC 9457).
 * Client errors carry a fixed detail per code, never the framework's message.
 * 5xx responses carry only `INTERNAL` and the request ID; the error itself is logged, never returned.
 */
export function registerProblemHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) =>
    sendProblem(reply, problem('NOT_FOUND', `No route for ${request.method} ${request.url}.`)),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      request.log.info({ err: error }, 'client error');
      const known = CLIENT_ERRORS[status];
      return sendProblem(
        reply,
        known
          ? problem(known.code, known.detail)
          : problem('CLIENT_ERROR', 'The request was rejected.', status),
      );
    }
    request.log.error({ err: error }, 'unhandled error');
    return sendProblem(reply, { ...problem('INTERNAL'), requestId: request.id });
  });
}
