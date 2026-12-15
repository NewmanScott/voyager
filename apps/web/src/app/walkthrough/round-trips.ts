import type { GeoPoint } from '@voyager/contracts';
import { isRunning } from '../trace/client-phase';
import type { ReadyLessonBase, RespondingHop, WaitingLesson, WalkthroughTrace } from './lesson';
import { routeMeasurer } from './measurer';
import { NUMBER, capitalised, placeName, roundMs } from './wording';

/** The Round trips Lesson (#62): what a round-trip time is, and how far light lets one go. */

/** One Hop's distance from the Origin, the shortest round trip light allows, and what the Probe measured. */
export interface RoundTripSum {
  hop: number;
  /** Where its location puts it, such as "Sydney, Australia". */
  place: string;
  /** About how far it is from the Origin, rounded. */
  distanceKm: number;
  /** The shortest possible round trip, there and back at 200 km per ms. */
  minimumMs: number;
  /** Its fastest measured round trip. */
  measuredMs: number;
}

export interface RoundTripsLesson extends ReadyLessonBase {
  id: 'round-trips';
  /** Who sent the packets: "the Probe", or "the Voyager server" when it traced the Route itself. */
  measurer: string;
  /** The sum for the Placed Hop farthest from the Origin; `null` without an Origin point or a Placed Hop. */
  sum: RoundTripSum | null;
  /** A Hop whose Implausible Location the sum proves impossible; `null` when there is none. */
  counterExample: RoundTripSum | null;
  /** The Hop opening the Lesson focuses: the sum's Hop, else none. */
  focusHop: number | null;
}

const ROUND_TRIPS_HEADING = 'How far a round trip can go';

/** Light in fibre covers about 200 km per ms, the figure Enrichment's plausibility rule uses (architecture.md §3.4). */
const FIBRE_KM_PER_MS = 200;
/** The mean radius of the Earth, for great-circle distances. */
const EARTH_RADIUS_KM = 6371;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The great-circle (haversine) distance between two points, in km. */
function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The shortest possible round trip to a point `km` away and back, at light's speed in fibre. */
function minimumRoundTripMs(km: number): number {
  return (2 * km) / FIBRE_KM_PER_MS;
}

/** "About" a distance: to the nearest 100 km, or 10 km under 1,000 km. */
function roundKm(km: number): number {
  const unit = km < 1000 ? 10 : 100;
  return Math.round(km / unit) * unit;
}

/** A Hop's sum from `from`, with its unrounded distance; `null` when its location has no point or no name. */
function sumFor(hop: RespondingHop, from: GeoPoint): { sum: RoundTripSum; exactKm: number } | null {
  const place = placeName(hop.location);
  if (hop.location.point === null || place === null) return null;
  const exactKm = distanceKm(from, hop.location.point);
  const sum = {
    hop: hop.index,
    place,
    distanceKm: roundKm(exactKm),
    minimumMs: roundMs(minimumRoundTripMs(exactKm)),
    measuredMs: hop.rtt.minMs,
  };
  return { sum, exactKm };
}

/** The sum for the Placed Hop farthest from the Origin; `null` without an Origin point or a Placed Hop. */
function farthestSum(hops: readonly RespondingHop[], from: GeoPoint | null): RoundTripSum | null {
  if (from === null) return null;
  let farthest: { sum: RoundTripSum; exactKm: number } | null = null;
  for (const hop of hops) {
    const measured = hop.placement.placed ? sumFor(hop, from) : null;
    if (measured !== null && (farthest === null || measured.exactKm > farthest.exactKm)) farthest = measured;
  }
  return farthest?.sum ?? null;
}

/**
 * The first Hop whose location was rejected as an Implausible Location that the Origin's own point
 * shows to be impossible: farther away than its fastest round trip lets light go and come back.
 */
function counterExample(hops: readonly RespondingHop[], from: GeoPoint | null): RoundTripSum | null {
  if (from === null) return null;
  for (const hop of hops) {
    if (hop.placement.placed || hop.placement.reason !== 'implausible') continue;
    const measured = sumFor(hop, from);
    if (measured !== null && minimumRoundTripMs(measured.exactKm) > hop.rtt.minMs) return measured.sum;
  }
  return null;
}

function hopRttText(hop: RespondingHop, role: string, measurer: string): string {
  const { minMs, avgMs, maxMs, samples } = hop.rtt;
  const times = samples === 1 ? 'once' : `${samples} times`;
  return `Hop ${hop.index}, ${role}, answered ${measurer} ${times}: ${minMs} ms at its fastest, ${avgMs} ms on average and ${maxMs} ms at its slowest.`;
}

const ROUND_TRIPS_HOW_IT_WORKS = [
  'A round-trip time (RTT) is how long a packet takes to reach a Hop and for its answer to come back. Traceroute sends a few packets to each Hop, so each has a fastest (min), an average (avg) and a slowest (max) round trip. The fastest is the closest to the real distance: anything slower spent extra time waiting in a queue or being answered by a busy Hop.',
  'Nothing travels faster than light, and in optical fibre light covers about 200 km per ms, two thirds of its speed in a vacuum. So a Hop d km away can never answer in less than 2 × d ÷ 200 ms: the packet has to get there and back. Real round trips take longer, because cables do not run in straight lines and every Hop on the way takes time to forward the packet.',
];

export function roundTripsLesson(trace: WalkthroughTrace): RoundTripsLesson | WaitingLesson | null {
  if (isRunning(trace.phase)) {
    return {
      id: 'round-trips',
      title: 'Round trips',
      heading: ROUND_TRIPS_HEADING,
      status: 'waiting',
      reason: 'waiting for locations',
    };
  }
  if (trace.phase !== 'ready') return null;
  const answered = trace.hops.filter((hop): hop is RespondingHop => hop.kind === 'responding');
  const last = answered.at(-1);
  if (last === undefined) return null;
  const ip = trace.destination?.ip ?? null;
  const destinationHop = answered.find((hop) => hop.ip === ip);
  const measurer = routeMeasurer(trace.origin);
  // A doubted Origin location (#54) would give impossible sums: none is done from it (#59).
  const doubted = trace.warnings.some((warning) => warning.code === 'ORIGIN_LOCATION_DOUBTFUL');
  const from = doubted ? null : (trace.origin?.location.point ?? null);
  const origin = trace.origin === null ? null : placeName(trace.origin.location);
  const sum = farthestSum(answered, from);
  const against = counterExample(answered, from);
  const whatHappened = [
    destinationHop === undefined
      ? hopRttText(last, 'the last to answer', measurer.name)
      : hopRttText(destinationHop, 'the Destination', measurer.name),
  ];
  if (doubted) {
    whatHappened.push(
      `${capitalised(measurer.name)}'s stated location${origin === null ? '' : `, ${origin},`} is doubted: its round trips are too fast for it (see the Warning). So distances from it can't be checked, and no sum is done here.`,
    );
  }
  // The figure lays out each sum's numbers; the text gives the reasoning (#59).
  if (sum !== null) {
    whatHappened.push(
      `The sum above is for Hop ${sum.hop}, the Placed Hop farthest from the Origin${origin === null ? '' : ` in ${origin}`}. Light in fibre covers about 200 km per ms, so no round trip there and back can be shorter than its distance allows.`,
    );
  }
  if (against !== null) {
    whatHappened.push(
      `A database placed Hop ${against.hop} in ${against.place}, but Hop ${against.hop} answered faster than light could get there and back, as its sum shows. That is physically impossible, so the location is wrong and Hop ${against.hop} is not drawn on the globe.`,
    );
  }
  return {
    id: 'round-trips',
    title: 'Round trips',
    heading: ROUND_TRIPS_HEADING,
    status: 'ready',
    measuredBy: measurer.line,
    measurer: measurer.name,
    whatHappened,
    howItWorks: ROUND_TRIPS_HOW_IT_WORKS,
    sum,
    counterExample: against,
    focusHop: sum?.hop ?? null,
  };
}

/** One sum as the panel lays it out: its caption, and each round trip's share of the longer one, for bars to one scale. */
export interface RoundTripSumView extends RoundTripSum {
  title: string;
  /** The distance as the text gives it, such as "16,500". */
  distance: string;
  /** Faster than light allows: the counter-example. */
  impossible: boolean;
  /** Percent of the longer of the two round trips. */
  minimumShare: number;
  measuredShare: number;
}

/** The Round trips Lesson's sums, the example first, then any counter-example, ready to draw. */
export function roundTripsView(lesson: RoundTripsLesson): {
  measurer: string;
  sums: RoundTripSumView[];
} {
  const view = (sum: RoundTripSum, title: string, impossible: boolean): RoundTripSumView => {
    const longest = Math.max(sum.minimumMs, sum.measuredMs);
    return {
      ...sum,
      title,
      distance: NUMBER.format(sum.distanceKm),
      impossible,
      minimumShare: longest === 0 ? 0 : (sum.minimumMs / longest) * 100,
      measuredShare: longest === 0 ? 0 : (sum.measuredMs / longest) * 100,
    };
  };
  const sums: RoundTripSumView[] = [];
  if (lesson.sum !== null) sums.push(view(lesson.sum, `Hop ${lesson.sum.hop} in ${lesson.sum.place}`, false));
  const against = lesson.counterExample;
  if (against !== null) sums.push(view(against, `Hop ${against.hop}, placed in ${against.place} by a database`, true));
  return { measurer: lesson.measurer, sums };
}
