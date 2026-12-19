import { z } from 'zod';
import { HttpCheck, Origin, Rtt } from './trace.js';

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
 * A name server's reply on the Delegation Path as a Trace Source reports it, before Enrichment
 * places it. Its address may still be private or reserved.
 */
export const RawDelegationReply = z.object({
  zone: z.string(),
  server: z.string(),
  ip: z.string().nullable(),
  timeMs: z.number().nonnegative(),
});
export type RawDelegationReply = z.infer<typeof RawDelegationReply>;

/** The Delegation Path as a Trace Source reports it: the `DelegationPath` before Enrichment. */
export const RawDelegationPath = z.object({
  referrals: z.array(RawDelegationReply),
  answer: RawDelegationReply.extend({ alias: z.string().nullable() }),
});
export type RawDelegationPath = z.infer<typeof RawDelegationPath>;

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
  delegationPath: RawDelegationPath.optional(),
});
export type TraceRecording = z.infer<typeof TraceRecording>;
