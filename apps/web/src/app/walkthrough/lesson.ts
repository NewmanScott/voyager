import type { FailureCode, Hop, Target, Trace, Warning } from '@voyager/contracts';
import type { ClientPhase } from '../trace/client-phase';
import type { DestinationView } from '../trace/trace-store';

/**
 * What every Lesson module shares (#59): the Trace snapshot they read and the shape of a Lesson.
 * Each Lesson lives in its own module and imports only this, so none of them imports another.
 */

/**
 * What the Walkthrough reads: a Trace snapshot, live or finished. The Phase is the client's, the
 * Target is `null` until the API has accepted it, and the Destination is TraceStore's: the DNS pick
 * or the IP-literal Target, `null` until known. `failure` is the code of a failed Trace (`null` for
 * one that failed with none), and `anycast` whether Enrichment found the Destination to be anycast.
 */
export type WalkthroughTrace = Pick<Trace, 'dns' | 'delegationPath' | 'origin' | 'summary' | 'httpCheck'> & {
  phase: ClientPhase;
  target: Target | null;
  destination: DestinationView | null;
  hops: readonly Hop[];
  warnings: readonly Warning[];
  failure: FailureCode | null;
  anycast: boolean;
};

export type LessonId =
  'url' | 'dns' | 'path' | 'round-trips' | 'silent-hops' | 'networks' | 'http' | 'limits' | 'dns-failure' | 'ipv4';

export interface LessonBase {
  id: LessonId;
  /** The Lesson's name on the rail. */
  title: string;
  /** The Lesson's heading in the panel. */
  heading: string;
}

/** What every ready Lesson has, whatever it is about. */
export interface ReadyLessonBase extends LessonBase {
  status: 'ready';
  /**
   * The line under the heading: who measured its numbers (`null` until the Origin is known), or, for
   * a Lesson about the Trace as a whole, that it is; `null` for a Lesson with no measurement.
   */
  byline: string | null;
  whatHappened: string[];
  howItWorks: string[];
}

export interface WaitingLesson extends LessonBase {
  status: 'waiting';
  reason: string;
}

export type RespondingHop = Extract<Hop, { kind: 'responding' }>;
