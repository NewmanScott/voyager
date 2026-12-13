import { z } from 'zod';

/** `GET /api/v1/health`: the status and the deployed git SHA, nothing else (security.md §8). */
export const HealthResponse = z.strictObject({
  status: z.literal('ok'),
  version: z.string().min(1),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
