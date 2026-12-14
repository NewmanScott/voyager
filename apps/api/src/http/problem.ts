import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { PROBLEM_CONTENT_TYPE, type Problem, type ProblemCode } from '@voyager/contracts';

const TITLES: Record<ProblemCode, string> = {
  INVALID_URL: 'Invalid URL',
  UNSUPPORTED_SCHEME: 'Unsupported scheme',
  PORT_NOT_ALLOWED: 'Port not allowed',
  CREDENTIALS_NOT_ALLOWED: 'Credentials not allowed',
  BLOCKED_DESTINATION: 'Blocked destination',
  TRACE_NOT_FOUND: 'Trace not found',
  BAD_REQUEST: 'Bad request',
  NOT_FOUND: 'Not found',
  PAYLOAD_TOO_LARGE: 'Payload too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  CLIENT_ERROR: 'Client error',
  INTERNAL: 'Internal error',
};

/** Framework client errors with a code of their own. Any other 4xx keeps its status as `CLIENT_ERROR`. */
const CLIENT_ERRORS: Partial<Record<number, { code: ProblemCode; detail: string }>> = {
  400: { code: 'BAD_REQUEST', detail: 'The request is malformed.' },
  404: { code: 'NOT_FOUND', detail: 'The requested resource does not exist.' },
  413: { code: 'PAYLOAD_TOO_LARGE', detail: 'The request body is too large.' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', detail: 'The request content type is not supported.' },
};

export function problem(code: ProblemCode, status: number, detail?: string): Problem {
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
    sendProblem(reply, problem('NOT_FOUND', 404, `No route for ${request.method} ${request.url}.`)),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      request.log.info({ err: error }, 'client error');
      const known = CLIENT_ERRORS[status];
      return sendProblem(
        reply,
        known
          ? problem(known.code, status, known.detail)
          : problem('CLIENT_ERROR', status, 'The request was rejected.'),
      );
    }
    request.log.error({ err: error }, 'unhandled error');
    return sendProblem(reply, { ...problem('INTERNAL', 500), requestId: request.id });
  });
}
