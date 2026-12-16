import type { GeoPoint, Hop } from '@voyager/contracts';
import type { HopSelection } from '../trace/selection';
import { type GlobeMarker, type GlobeRoute, selectionOf } from './globe-route';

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
 * One segment of the Replay: a drawn arc, from one marker to the next in Route order. A dashed arc
 * over Unplaced Hops is one segment.
 */
export interface ReplaySegment {
  /** The id of the arc it follows. */
  id: string;
  /** The Hops (or the Origin) at its ends, so the Hop strip can mark where the packet is (#71). */
  from: HopSelection;
  to: HopSelection;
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
function minRttMs(marker: GlobeMarker | undefined, hops: readonly Hop[]): number {
  if (marker === undefined || marker.hopIndex === null) return 0;
  const hop = hops.find(({ index }) => index === marker.hopIndex);
  return hop?.kind === 'responding' ? hop.rtt.minMs : 0;
}

/** The Replay's segments: the Route's drawn arcs, in Route order. */
export function replaySegments({ markers, arcs }: GlobeRoute, hops: readonly Hop[]): ReplaySegment[] {
  const marker = (id: string) => markers.find((candidate) => candidate.id === id);
  // Every arc joins two of the Route's markers; only the Origin's has no Hop.
  const selection = (id: string): HopSelection => {
    const found = marker(id);
    return found === undefined ? 'origin' : selectionOf(found);
  };
  return arcs.map((arc) => ({
    id: arc.id,
    from: selection(arc.fromId),
    to: selection(arc.toId),
    start: { lat: arc.startLat, lng: arc.startLng },
    end: { lat: arc.endLat, lng: arc.endLng },
    deltaRttMs: minRttMs(marker(arc.toId), hops) - minRttMs(marker(arc.fromId), hops),
  }));
}

/** How long a segment takes on screen at 1×. Negative ΔRTT is clamped to the floor (FR-20). */
function durationMs({ deltaRttMs }: ReplaySegment): number {
  return Math.max(deltaRttMs, SHORTEST_SEGMENT_RTT_MS) * REPLAY_MS_PER_RTT_MS;
}

/** Where the packet is after `elapsedMs` of Replay time; `null` when there is no Replay. */
export function packetAt(segments: readonly ReplaySegment[], elapsedMs: number): ReplayPosition | null {
  if (segments.length === 0) return null;
  const loopMs = segments.reduce((total, segment) => total + durationMs(segment), DESTINATION_PAUSE_MS);
  const intoLoop = elapsedMs % loopMs;
  let start = 0;
  for (const [index, segment] of segments.entries()) {
    const duration = durationMs(segment);
    if (intoLoop < start + duration) return { kind: 'travelling', segment: index, fraction: (intoLoop - start) / duration };
    start += duration;
  }
  return { kind: 'at-destination' };
}

/**
 * The Hop the packet is at after `elapsedMs` of Replay time (#71): the last marker it reached, so
 * the start of the arc it is travelling, or the Destination while it waits there. `null` when there
 * is no Replay.
 */
export function replayCurrentHop(segments: readonly ReplaySegment[], elapsedMs: number): HopSelection | null {
  const position = packetAt(segments, elapsedMs);
  if (position === null) return null;
  const segment = position.kind === 'travelling' ? segments[position.segment] : segments.at(-1);
  if (segment === undefined) return null;
  return position.kind === 'travelling' ? segment.from : segment.to;
}

/**
 * How high globe.gl raises an arc, per radian of great-circle angle between its ends. The globe sets
 * it on globe.gl, so the packet's path and the drawn arc can't drift apart.
 */
export const ARC_ALTITUDE_AUTO_SCALE = 0.5;

/** globe.gl puts a raised arc's Bézier control points at this many times the arc's altitude. */
const CONTROL_POINT_ALTITUDE_FACTOR = 1.5;

/** A point above the globe; `altitude` is in globe radii. */
export type PacketPoint = GeoPoint & { altitude: number };

type Vector = readonly [x: number, y: number, z: number];

const RADIANS = Math.PI / 180;

/** Keeps a cosine rounded just past ±1 inside `Math.acos`'s domain. */
const clampUnit = (cosine: number): number => Math.min(1, Math.max(-1, cosine));

/** globe.gl's axes, with the globe's radius as 1. */
function toVector({ lat, lng }: GeoPoint, altitude: number): Vector {
  const phi = (90 - lat) * RADIANS;
  const theta = (90 - lng) * RADIANS;
  const r = 1 + altitude;
  return [r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta)];
}

function toPacketPoint([x, y, z]: Vector): PacketPoint {
  const r = Math.hypot(x, y, z);
  const lng = 90 - Math.atan2(z, x) / RADIANS;
  return {
    lat: 90 - Math.acos(clampUnit(y / r)) / RADIANS,
    lng: ((((lng + 180) % 360) + 360) % 360) - 180,
    altitude: r - 1,
  };
}

const scaled = (v: Vector, by: number): Vector => [v[0] * by, v[1] * by, v[2] * by];
const sum = (...vectors: Vector[]): Vector =>
  vectors.reduce<Vector>((total, v) => [total[0] + v[0], total[1] + v[1], total[2] + v[2]], [0, 0, 0]);

/**
 * Where the packet is, `fraction` of the way along a segment's arc. globe.gl draws a raised arc as a
 * cubic Bézier curve: from the ground at each end, with control points a quarter and three quarters
 * of the way along the great circle, at `CONTROL_POINT_ALTITUDE_FACTOR` times the arc's altitude.
 * This follows the same curve.
 */
export function packetPoint({ start, end }: ReplaySegment, fraction: number): PacketPoint {
  const [a, b] = [toVector(start, 0), toVector(end, 0)];
  const angle = Math.acos(clampUnit(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  if (angle === 0) return { ...start, altitude: 0 };
  const alongGreatCircle = (t: number): Vector =>
    scaled(sum(scaled(a, Math.sin((1 - t) * angle)), scaled(b, Math.sin(t * angle))), 1 / Math.sin(angle));
  const controlRadius = 1 + CONTROL_POINT_ALTITUDE_FACTOR * ((angle / 2) * ARC_ALTITUDE_AUTO_SCALE);
  const [p1, p2] = [scaled(alongGreatCircle(0.25), controlRadius), scaled(alongGreatCircle(0.75), controlRadius)];
  const t = fraction;
  const u = 1 - t;
  return toPacketPoint(sum(scaled(a, u ** 3), scaled(p1, 3 * u ** 2 * t), scaled(p2, 3 * u * t ** 2), scaled(b, t ** 3)));
}

/** Where the globe draws the packet after `elapsedMs` of Replay time; `null` when there is no Replay. */
export function replayPacket(segments: readonly ReplaySegment[], elapsedMs: number): PacketPoint | null {
  const position = packetAt(segments, elapsedMs);
  if (position === null) return null;
  if (position.kind === 'travelling') {
    const segment = segments[position.segment];
    return segment === undefined ? null : packetPoint(segment, position.fraction);
  }
  const last = segments.at(-1);
  return last === undefined ? null : { ...last.end, altitude: 0 };
}
