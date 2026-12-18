import { z } from 'zod';
import { DelegationPath, DnsResult, Hop, HttpCheck, Origin, Phase, Timestamp, Trace, TraceFailure, Warning } from './trace.js';

/** `phase` event data: every change of Phase. */
export const PhaseChange = z.object({ phase: Phase, at: Timestamp });
export type PhaseChange = z.infer<typeof PhaseChange>;

/** `failed` event data: the Trace reached `failed`. */
export const TraceFailed = TraceFailure.extend({ at: Timestamp });
export type TraceFailed = z.infer<typeof TraceFailed>;

/**
 * Every SSE event a Trace emits (api.md §2): the SSE `event` name and its JSON `data`.
 * A `hop` event with an `index` already seen replaces that Hop (it has been enriched).
 */
export const TraceEvent = z.discriminatedUnion('event', [
  z.object({ event: z.literal('phase'), data: PhaseChange }),
  z.object({ event: z.literal('dns'), data: DnsResult }),
  z.object({ event: z.literal('delegationPath'), data: DelegationPath }),
  z.object({ event: z.literal('origin'), data: Origin }),
  z.object({ event: z.literal('hop'), data: Hop }),
  z.object({ event: z.literal('httpCheck'), data: HttpCheck }),
  z.object({ event: z.literal('warning'), data: Warning }),
  z.object({ event: z.literal('completed'), data: Trace }),
  z.object({ event: z.literal('failed'), data: TraceFailed }),
]);
export type TraceEvent = z.infer<typeof TraceEvent>;
export type TraceEventName = TraceEvent['event'];

/** Every SSE event name, so a client can listen for each one. */
export const TRACE_EVENT_NAMES: readonly TraceEventName[] = TraceEvent.options.map(
  (option) => option.shape.event.value,
);

/** The SSE stream closes after either of these. */
export const TERMINAL_EVENT_NAMES: readonly TraceEventName[] = ['completed', 'failed'];
