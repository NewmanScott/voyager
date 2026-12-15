import type { GeoPoint, Hop } from '@voyager/contracts';
import type { GlobeMarker } from './globe-route';

/**
 * The Replay engine (FR-19 to FR-21): pure, so it reads no clock. The page's clock advances by
 * `dt × speed` each frame, and the engine says where the packet is at that elapsed time.
 */

/** On screen at 1×, each ms of ΔRTT takes this long. */
export const REPLAY_MS_PER_RTT_MS = 40;
/** A segment with less ΔRTT than this (or a negative one) takes this much: 200 ms at 1×. */
export const SHORTEST_SEGMENT_RTT_MS = 5;
/** The packet waits this long at the Destination, then the Replay loops from the Origin (FR-21). */
export const DESTINATION_PAUSE_MS = 1500;

/** The speeds the Viewer can pick (FR-22). */
export const REPLAY_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/**
 * The Replay's clock. `elapsedMs` is Replay time: it grows by `dt × speed` while playing, so a speed
 * change partway through never makes the packet jump. Pausing stops it; restarting sets it to 0.
 */
export interface ReplayClock {
  readonly elapsedMs: number;
  readonly speed: ReplaySpeed;
  readonly playing: boolean;
}

/** A clock at the Origin: playing, or paused when reduced motion is preferred (FR-23). */
export function startClock({ playing, speed = 1 }: { playing: boolean; speed?: ReplaySpeed }): ReplayClock {
  return { elapsedMs: 0, speed, playing };
}

/** The clock `dtMs` of real time later. */
export function advance(clock: ReplayClock, dtMs: number): ReplayClock {
  return clock.playing ? { ...clock, elapsedMs: clock.elapsedMs + dtMs * clock.speed } : clock;
}

/**
 * One leg of the Replay: a drawn arc, from one marker to the next in Route order. A dashed arc over
 * Unplaced Hops is one segment.
 */
export interface ReplaySegment {
  /** The id of the arc it follows. */
  id: string;
  start: GeoPoint;
  end: GeoPoint;
  /** The minimum RTT at its end minus at its start; the Origin counts as 0 ms. */
  deltaRttMs: number;
}

/** Where the packet is on the Route. */
export type ReplayPosition =
  /** On segment `segment`, `fraction` of the way along it. */
  | { kind: 'travelling'; segment: number; fraction: number }
  /** Arrived, in the pause before the Replay loops. */
  | { kind: 'at-destination' };

/** The minimum RTT at a marker: the least noisy, as placement uses (architecture §3.4). */
function minRttMs(marker: GlobeMarker, hops: readonly Hop[]): number {
  if (marker.hopIndex === null) return 0;
  const hop = hops.find(({ index }) => index === marker.hopIndex);
  return hop?.kind === 'responding' ? hop.rtt.minMs : 0;
}

/** The Replay's segments: one per drawn arc, joining the markers in Route order. */
export function replaySegments(markers: readonly GlobeMarker[], hops: readonly Hop[]): ReplaySegment[] {
  return markers.slice(1).flatMap((to, i) => {
    const from = markers[i];
    if (from === undefined) return [];
    return [
      {
        id: `${from.id}-${to.id}`,
        start: { lat: from.lat, lng: from.lng },
        end: { lat: to.lat, lng: to.lng },
        deltaRttMs: minRttMs(to, hops) - minRttMs(from, hops),
      },
    ];
  });
}

/** How long a segment takes on screen at 1×. Negative ΔRTT is clamped to the floor (FR-20). */
function durationMs({ deltaRttMs }: ReplaySegment): number {
  return Math.max(deltaRttMs, SHORTEST_SEGMENT_RTT_MS) * REPLAY_MS_PER_RTT_MS;
}

/** Where the packet is after `elapsedMs` of Replay time; `null` when there is no Replay. */
export function packetAt(segments: readonly ReplaySegment[], elapsedMs: number): ReplayPosition | null {
  if (segments.length === 0) return null;
  const loopMs = segments.reduce((sum, leg) => sum + durationMs(leg), DESTINATION_PAUSE_MS);
  const intoLoop = elapsedMs % loopMs;
  let start = 0;
  for (const [segment, leg] of segments.entries()) {
    const duration = durationMs(leg);
    if (intoLoop < start + duration) return { kind: 'travelling', segment, fraction: (intoLoop - start) / duration };
    start += duration;
  }
  return { kind: 'at-destination' };
}
