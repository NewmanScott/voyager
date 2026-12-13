import { z } from 'zod';

/**
 * `GET /api/v1/health`: the status and the deployed git SHA (security.md §8).
 * A plain object, so a client tolerates fields a newer API adds; the API's own test
 * asserts it returns exactly these keys and nothing else.
 */
export const HealthResponse = z.object({
  status: z.literal('ok'),
  version: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
