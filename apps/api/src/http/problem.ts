import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { PROBLEM_CONTENT_TYPE, type Problem, type ProblemCode } from '@voyager/contracts';

const TITLES: Record<ProblemCode, string> = {
  BAD_REQUEST: 'Bad request',
  NOT_FOUND: 'Not found',
  INTERNAL: 'Internal error',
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

function send(reply: FastifyReply, body: Problem): FastifyReply {
  return reply.code(body.status).type(PROBLEM_CONTENT_TYPE).send(body);
}

/**
 * Every error leaves the API as `application/problem+json` (RFC 9457).
 * 5xx responses carry only `INTERNAL` and the request ID; the error itself is logged, never returned.
 */
export function registerProblemHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) =>
    send(reply, problem('NOT_FOUND', 404, `No route for ${request.method} ${request.url}.`)),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      request.log.info({ err: error }, 'client error');
      return send(reply, problem('BAD_REQUEST', status, error.message));
    }
    request.log.error({ err: error }, 'unhandled error');
    return send(reply, { ...problem('INTERNAL', 500), requestId: request.id });
  });
}
