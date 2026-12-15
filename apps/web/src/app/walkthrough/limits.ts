import { isRunning } from '../trace/client-phase';
import type { ReadyLessonBase, WaitingLesson, WalkthroughTrace } from './lesson';
import { routeMeasurer } from './measurer';

/**
 * The Limits Lesson (#65): what this Trace can't show. It closes the Walkthrough, so it is ready
 * only once the Trace is, and it measures nothing of its own.
 */

export interface LimitsLesson extends ReadyLessonBase {
  id: 'limits';
}

const LIMITS_TITLE = 'Limits';
const LIMITS_HEADING = 'What this Trace cannot show';

const LIMITS_HOW_IT_WORKS = [
  'Traceroute learns about a Hop only from the answers it sends back, and an answer says nothing about the way it travelled. Routes on the internet are chosen by each network separately, for each direction, so the way out and the way back are often different, and a round trip is the sum of both.',
  'Measuring from many places at once, and from both ends, shows more of the picture. Voyager makes one measurement from one Probe, which is enough to see real Hops, real networks and real round trips, but not every way a packet could go.',
];

export function limitsLesson(trace: WalkthroughTrace): LimitsLesson | WaitingLesson | null {
  if (isRunning(trace.phase)) {
    return { id: 'limits', title: LIMITS_TITLE, heading: LIMITS_HEADING, status: 'waiting', reason: 'waiting for the Trace to finish' };
  }
  if (trace.phase !== 'ready') return null;
  const { origin, destination } = trace;
  const place =
    origin === null ? 'one Probe' : origin.kind === 'server' ? `the Voyager server, ${origin.label}` : `the Probe, ${origin.label}`;
  const measurer = routeMeasurer(origin).name;
  const whatHappened = [
    `This Trace was measured from one place: ${place}. From another Origin the Route, its Hops and its round trips could all be different.`,
    'Traceroute sees only the way out. Each answer came back by a return path, which may not be the Route shown, and every round trip includes the time the way back took.',
    'The Replay is a reconstruction: it moves markers along the drawn Route in proportion to the measured round-trip times. No packet was captured or followed.',
  ];
  if (trace.anycast && destination !== null) {
    whatHappened.push(
      `The Destination, ${destination.ip}, is anycast: the same address is announced from many locations at once, and ${measurer} reached the nearest. It has no one location, so it is not placed on the globe.`,
    );
  }
  return {
    id: 'limits',
    title: LIMITS_TITLE,
    heading: LIMITS_HEADING,
    status: 'ready',
    measuredBy: null,
    whatHappened,
    howItWorks: LIMITS_HOW_IT_WORKS,
  };
}
