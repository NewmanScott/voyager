import type { Origin } from '@voyager/contracts';

/**
 * Who measured a Lesson's numbers (#59), in one place: the Route and the HTTP Check by the Origin (a
 * Probe, or the Voyager server tracing itself), DNS by the Voyager server.
 */
export interface Measurer {
  /** As a sentence names it: "the Probe", or "the Voyager server" when it traced the Route itself. */
  name: string;
  /** The Lesson's "measured by" line; `null` until the Origin is known: the claim waits for the measurement. */
  line: string | null;
}

/** Who measured the Route and the HTTP Check. */
export function routeMeasurer(origin: Origin | null): Measurer {
  const name = origin?.kind === 'server' ? 'the Voyager server' : 'the Probe';
  return {
    name,
    line: origin === null ? null : `Measured by ${name}: ${origin.label}`,
  };
}

/** Who looked the Target's name up: always the Voyager server, named by its resolver when it sent one. */
export function lookedUpBy(resolver: string | null): string {
  return resolver === null ? 'Looked up by the Voyager server' : `Looked up by the Voyager server: ${resolver}`;
}
