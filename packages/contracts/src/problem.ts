import { z } from 'zod';

/**
 * Problem codes reported as HTTP errors (api.md §5).
 * Later milestones add the Trace-specific codes; `NOT_FOUND` and `BAD_REQUEST`
 * cover unknown routes and malformed requests that no specific code describes.
 */
export const ProblemCode = z.enum(['BAD_REQUEST', 'NOT_FOUND', 'INTERNAL']);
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
