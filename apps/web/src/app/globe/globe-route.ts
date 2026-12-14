import type { Hop, Origin } from '@voyager/contracts';
import { locationText } from '../panels/route-text';
import type { ClientPhase } from '../trace/trace-store';

/** What the globe is drawn from: the parts of the current Trace that have places. */
export interface GlobeRouteInput {
  phase: ClientPhase;
  origin: Origin | null;
  /** The IP being traced, so the Hop that is the Destination can be drawn as the Destination. */
  destinationIp: string | null;
  /** The Route so far, in TTL order. */
  hops: readonly Hop[];
}

/**
 * One marker on the globe: the Origin, a Placed Hop or the Destination (FR-15). The Destination is
 * the Hop whose IP is the Destination's, drawn only when that Hop is Placed: a Route that never
 * reached it has no Hop there to draw.
 */
export interface GlobeMarker {
  id: string;
  kind: 'origin' | 'hop' | 'destination';
  /** The Hop's TTL position; `null` for the Origin. */
  hopIndex: number | null;
  lat: number;
  lng: number;
  colour: string;
  /** Drawn faint until the Trace is `ready`. */
  faint: boolean;
  /** Says what the marker is and where, labelled approximate (FR-18). */
  label: string;
}

/**
 * An arc joining two consecutive markers. It is solid only between adjacent TTLs; over Hops that are
 * not Placed (Unplaced, Silent or Internal) it is dashed, with a label saying how many (FR-15).
 */
export interface GlobeArc {
  id: string;
  fromId: string;
  toId: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  /** The Hops between the two markers that are not drawn. */
  hiddenHops: number;
  dashed: boolean;
  /** "N hops not shown" on a dashed arc; `null` on a solid one. */
  label: string | null;
  /** Halfway along the great circle, where the label goes. */
  labelLat: number;
  labelLng: number;
  faint: boolean;
}

export interface GlobeRoute {
  /** In Route order: the Origin, then Placed Hops in TTL order, the Destination last. */
  markers: GlobeMarker[];
  arcs: GlobeArc[];
}

const ORIGIN_COLOUR = '#e5e7eb';

/** The single-hue RTT scale: pale at 0 ms, deep at the Trace's largest average RTT. */
const HUE = 28;
const PALE_LIGHTNESS = 85;
const DEEP_LIGHTNESS = 50;

/** A Hop's colour on the RTT scale. `rtt.avg` is already cumulative from the Origin. */
function rttColour(avgMs: number, largestAvgMs: number): string {
  const share = largestAvgMs > 0 ? Math.min(Math.max(avgMs / largestAvgMs, 0), 1) : 0;
  const lightness = PALE_LIGHTNESS - share * (PALE_LIGHTNESS - DEEP_LIGHTNESS);
  return `hsl(${HUE} 100% ${lightness}%)`;
}

function averageRtt(hop: Hop): number | null {
  if (hop.kind === 'silent' || hop.rtt === null) return null;
  return hop.rtt.avgMs;
}

/** A Responding Hop with a city-level point that passed the plausibility check, with that point. */
function placedPoint(hop: Hop): { lat: number; lng: number } | null {
  if (hop.kind !== 'responding' || !hop.placement.placed) return null;
  return hop.location.point;
}

/** Maps the current Trace to globe markers and arcs. Pure: never guesses a position. */
export function toGlobeRoute({ phase, origin, destinationIp, hops }: GlobeRouteInput): GlobeRoute {
  const markers: GlobeMarker[] = [];
  const faint = phase !== 'ready';
  const point = origin?.location.point;
  if (origin && point) {
    markers.push({
      id: 'origin',
      kind: 'origin',
      hopIndex: null,
      lat: point.lat,
      lng: point.lng,
      colour: ORIGIN_COLOUR,
      faint,
      label: `Origin: ${locationText(origin.location)}`,
    });
  }
  const largestAvgMs = Math.max(0, ...hops.map((hop) => averageRtt(hop) ?? 0));
  let destinationDrawn = false;
  for (const hop of hops) {
    const hopPoint = placedPoint(hop);
    if (hop.kind !== 'responding' || hopPoint === null) continue;
    const isDestination = hop.ip === destinationIp;
    // The Destination can answer at several TTLs: only the first is its marker, so ids stay unique.
    if (isDestination && destinationDrawn) continue;
    destinationDrawn ||= isDestination;
    markers.push({
      id: isDestination ? 'destination' : `hop-${hop.index}`,
      kind: isDestination ? 'destination' : 'hop',
      hopIndex: hop.index,
      lat: hopPoint.lat,
      lng: hopPoint.lng,
      colour: rttColour(hop.rtt.avgMs, largestAvgMs),
      faint,
      label: `${isDestination ? `Destination (Hop ${hop.index})` : `Hop ${hop.index}`}: ${locationText(hop.location)}`,
    });
  }
  return { markers, arcs: arcsBetween(markers, faint) };
}

/** The Origin is TTL 0, before the first Hop. */
function ttl(marker: GlobeMarker): number {
  return marker.hopIndex ?? 0;
}

function arcsBetween(markers: readonly GlobeMarker[], faint: boolean): GlobeArc[] {
  const arcs: GlobeArc[] = [];
  let from: GlobeMarker | null = null;
  for (const to of markers) {
    if (from !== null) arcs.push(arcBetween(from, to, faint));
    from = to;
  }
  return arcs;
}

function arcBetween(from: GlobeMarker, to: GlobeMarker, faint: boolean): GlobeArc {
  const hiddenHops = ttl(to) - ttl(from) - 1;
  const middle = greatCircleMidpoint(from, to);
  return {
    id: `${from.id}-${to.id}`,
    fromId: from.id,
    toId: to.id,
    startLat: from.lat,
    startLng: from.lng,
    endLat: to.lat,
    endLng: to.lng,
    hiddenHops,
    dashed: hiddenHops > 0,
    label: hiddenHops > 0 ? hopsNotShownText(hiddenHops) : null,
    labelLat: middle.lat,
    labelLng: middle.lng,
    faint,
  };
}

function hopsNotShownText(count: number): string {
  return `${count} ${count === 1 ? 'hop' : 'hops'} not shown`;
}

const RADIANS = Math.PI / 180;

function greatCircleMidpoint(a: GlobeMarker, b: GlobeMarker): { lat: number; lng: number } {
  const [lat1, lng1, lat2] = [a.lat * RADIANS, a.lng * RADIANS, b.lat * RADIANS];
  const dLng = (b.lng - a.lng) * RADIANS;
  const bx = Math.cos(lat2) * Math.cos(dLng);
  const by = Math.cos(lat2) * Math.sin(dLng);
  const lat = Math.atan2(Math.sin(lat1) + Math.sin(lat2), Math.sqrt((Math.cos(lat1) + bx) ** 2 + by ** 2));
  const lng = lng1 + Math.atan2(by, Math.cos(lat1) + bx);
  return { lat: lat / RADIANS, lng: lng / RADIANS };
}

/**
 * The Route as text, for a browser without WebGL (FR-27): the marker labels in Route order, with
 * "N hops not shown" between two markers wherever the globe would draw a dashed arc.
 */
export function routeOutline({ markers, arcs }: GlobeRoute): string[] {
  return markers.flatMap((marker) => {
    const gap = arcs.find((arc) => arc.toId === marker.id)?.label;
    return gap ? [gap, marker.label] : [marker.label];
  });
}
