import type { Phase } from '@voyager/contracts';

/** The Phase as the client sees it: `idle` before any submission, `submitting` until the 202. */
export type ClientPhase = 'idle' | 'submitting' | Phase;

/** The Phases of a Trace still under way: submitted and not yet `ready` or `failed`. */
export function isRunning(phase: ClientPhase): boolean {
  return RUNNING.includes(phase);
}

const RUNNING: readonly ClientPhase[] = ['submitting', 'resolving', 'tracing', 'enriching'];
