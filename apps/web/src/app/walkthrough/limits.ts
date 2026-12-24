import type { Origin } from '@voyager/contracts';
import { toGlobeRoute } from '../globe/globe-route';
import { isRunning } from '../trace/client-phase';
import type { ReadyLessonBase, WaitingLesson, WalkthroughTrace } from './lesson';
import { counted } from './wording';

/**
 * The Limits Lesson (#65): what this Trace can't show. It closes the Walkthrough, so it is ready
 * once the Trace is, or once it has timed out, and it measures nothing of its own. It says only what
 * arrived: each sentence is about data this Trace has.
 */

export interface LimitsLesson extends ReadyLessonBase {
  id: 'limits';
}

const LIMITS_TITLE = 'Limits';
const LIMITS_HEADING = 'What this Trace cannot show';

const LIMITS_HOW_IT_WORKS = [
  'Routes on the internet are chosen by each network separately, and for each direction, by its own policy and agreements, so the way out and the way back are often different.',
  'Measuring from many places at once, and from both ends of a Route, shows more of the picture than any one Trace can: that is how network operators study the internet.',
];

/** "the Globalping Probe in Ashburn, US (AS14618)", or the Voyager server with its label. */
function originText(origin: Origin): string {
  if (origin.kind === 'server') return `the Voyager server, ${origin.label}`;
  const place = [origin.location.city, origin.location.country].filter((part) => part !== null).join(', ');
  if (place === '') return `the Probe, ${origin.label}`;
  const asn = origin.network.asn === null ? '' : ` (AS${origin.network.asn})`;
  return `the Globalping Probe in ${place}${asn}`;
}

/** How the Trace was cut short, if it was: timed out (TRACE_TIMEOUT), or stopped early (TRACE_TRUNCATED). */
function cutShortText(trace: WalkthroughTrace): string | null {
  const count = counted(trace.hops.length, 'Hop', 'Hops');
  if (trace.phase === 'failed') {
    return trace.hops.length === 0
      ? 'The Trace timed out before any Hop answered, so there is no Route to show.'
      : `The Trace timed out after ${count}; the Route shown is incomplete.`;
  }
  return trace.warnings.some((warning) => warning.code === 'TRACE_TRUNCATED')
    ? `The Trace stopped after ${count}, before it finished; the Route shown is incomplete.`
    : null;
}

/** Whether the globe draws at least two markers, the least a Replay moves between. */
function hasRouteToReplay(trace: WalkthroughTrace): boolean {
  const route = toGlobeRoute({
    phase: trace.phase,
    origin: trace.origin,
    destinationIp: trace.destination?.ip ?? null,
    hops: trace.hops,
    delegationPath: null,
    highlightedHop: null,
    selectedHop: null,
  });
  return route.markers.length >= 2;
}

/** The one line on what this Trace did show, from what arrived. */
function shownText(trace: WalkthroughTrace): string | null {
  if (trace.hops.length > 0) {
    return `What it does show was measured: ${counted(trace.hops.length, 'Hop', 'Hops')} on the way out, and the round trips of those that answered.`;
  }
  return trace.dns === null ? null : 'What it does show was measured before the time ran out: the DNS answer.';
}

export function limitsLesson(trace: WalkthroughTrace): LimitsLesson | WaitingLesson | null {
  if (isRunning(trace.phase)) {
    return { id: 'limits', title: LIMITS_TITLE, heading: LIMITS_HEADING, status: 'waiting', reason: 'waiting for the Trace to finish' };
  }
  const timedOut = trace.phase === 'failed' && trace.failure === 'TRACE_TIMEOUT';
  if (trace.phase !== 'ready' && !timedOut) return null;
  const { origin, destination, hops } = trace;
  const whatHappened = [
    cutShortText(trace),
    origin === null
      ? null
      : `This Trace was measured from one place: ${originText(origin)}. From another Origin the Route, its Hops and its round trips could all be different.`,
    hops.some((hop) => hop.kind === 'responding')
      ? 'Traceroute sees only the way out. Each answer came back by a return path, which may not be the Route shown, and every round trip includes the time the way back took.'
      : null,
    hops.some((hop) => hop.kind === 'responding' && hop.placement.placed)
      ? "The Placed Hops' locations come from lookups in RIPE IPmap, Hop hostnames and GeoLite2, so they are approximate."
      : null,
    hasRouteToReplay(trace)
      ? 'Where the Route is replayed on the globe, the Replay is a reconstruction: it moves a marker along the drawn Route at one steady speed, so the round-trip times do not set its pace. No packet was captured or followed.'
      : null,
    trace.anycast && destination !== null
      ? `RIPE IPmap's lookup found the Destination, ${destination.ip}, to be anycast: the same address is announced from many locations at once. It has no one location, so it is not placed on the globe.`
      : null,
    shownText(trace),
  ].filter((paragraph) => paragraph !== null);
  return {
    id: 'limits',
    title: LIMITS_TITLE,
    heading: LIMITS_HEADING,
    status: 'ready',
    byline: 'About this Trace as a whole',
    whatHappened,
    howItWorks: LIMITS_HOW_IT_WORKS,
  };
}
