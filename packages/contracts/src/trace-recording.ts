import { z } from 'zod';
import { DelegationPath, HttpCheck, Origin, Rtt } from './trace.js';

/**
 * A Hop as a Trace Source reports it: before the API redacts Internal Hops and before
 * Enrichment. A Responding address here may still be private or reserved (security.md §8).
 */
export const RawHop = z.discriminatedUnion('kind', [
  z.object({
    index: z.number().int().min(1),
    kind: z.literal('responding'),
    ip: z.string(),
    hostname: z.string().nullable(),
    rtt: Rtt,
    lossPercent: z.number().nullable(),
  }),
  z.object({
    index: z.number().int().min(1),
    kind: z.literal('silent'),
    lossPercent: z.number().nullable(),
  }),
]);
export type RawHop = z.infer<typeof RawHop>;

/**
 * One recorded Trace Source run, as the fake Trace Source plays it back (testing.md §3): the
 * Origin, the Route in TTL order, the HTTP Check and, when recorded, the Target hostname's
 * Delegation Path. `destinationIp` is the Destination the
 * run was recorded against; a playback swaps it for the Destination being traced.
 */
export const TraceRecording = z.object({
  description: z.string(),
  destinationIp: z.string(),
  origin: Origin,
  hops: z.array(RawHop),
  httpCheck: HttpCheck,
  delegationPath: DelegationPath.optional(),
});
export type TraceRecording = z.infer<typeof TraceRecording>;
