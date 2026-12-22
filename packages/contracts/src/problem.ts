import { z } from 'zod';

/**
 * Problem codes reported as HTTP errors (api.md §5).
 * The 429 codes come from the abuse limits (security.md §7). The generic codes cover what the
 * framework rejects before any route runs: malformed requests, unknown routes,
 * oversized bodies, unsupported content types, and any other client error.
 */
export const ProblemCode = z.enum([
  'INVALID_URL',
  'UNSUPPORTED_SCHEME',
  'PORT_NOT_ALLOWED',
  'CREDENTIALS_NOT_ALLOWED',
  'BLOCKED_DESTINATION',
  'TRACE_NOT_FOUND',
  'RATE_LIMITED',
  'CONCURRENT_TRACE',
  'CAPACITY_EXCEEDED',
  'BAD_REQUEST',
  'NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'CLIENT_ERROR',
  'INTERNAL',
]);
export type ProblemCode = z.infer<typeof ProblemCode>;

/** An RFC 9457 problem body, served as `application/problem+json`. */
export const Problem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: ProblemCode,
  detail: z.string().optional(),
  requestId: z.string().optional(),
});
export type Problem = z.infer<typeof Problem>;

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
