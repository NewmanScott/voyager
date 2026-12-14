import { z } from 'zod';
import { DnsResult, FailureCode, Phase, Trace, Warning } from './trace.js';

const Timestamp = z.iso.datetime();

/** `phase` event data: every change of Phase. */
export const PhaseChange = z.object({ phase: Phase, at: Timestamp });
export type PhaseChange = z.infer<typeof PhaseChange>;

/** `failed` event data: the Trace reached `failed`. */
export const TraceFailed = z.object({ code: FailureCode, message: z.string(), at: Timestamp });
export type TraceFailed = z.infer<typeof TraceFailed>;

/**
 * Every SSE event a Trace emits (api.md §2): the SSE `event` name and its JSON `data`.
 * Later milestones add `origin`, `hop` and `httpCheck`.
 */
export const TraceEvent = z.discriminatedUnion('event', [
  z.object({ event: z.literal('phase'), data: PhaseChange }),
  z.object({ event: z.literal('dns'), data: DnsResult }),
  z.object({ event: z.literal('warning'), data: Warning }),
  z.object({ event: z.literal('completed'), data: Trace }),
  z.object({ event: z.literal('failed'), data: TraceFailed }),
]);
export type TraceEvent = z.infer<typeof TraceEvent>;
export type TraceEventName = TraceEvent['event'];

/** Every SSE event name, so a client can listen for each one. */
export const TRACE_EVENT_NAMES: readonly TraceEventName[] = [
  'phase',
  'dns',
  'warning',
  'completed',
  'failed',
];

/** The SSE stream closes after either of these. */
export const TERMINAL_EVENT_NAMES: readonly TraceEventName[] = ['completed', 'failed'];
