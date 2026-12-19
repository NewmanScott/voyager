import { CountryCode, type DelegationPath, type GeoPoint, type Hop, type Origin } from '@voyager/contracts';
import { countryName } from '../core/country-name';
import { locationText, zoneText } from '../panels/route-text';
import type { HopSelection } from '../trace/selection';
import type { ClientPhase } from '../trace/trace-store';

/** What the globe is drawn from: the parts of the current Trace that have places. */
export interface GlobeRouteInput {
  phase: ClientPhase;
  origin: Origin | null;
  /** The IP being traced, so the Hop that is the Destination can be drawn as the Destination. */
  destinationIp: string | null;
  /** The Route so far, in TTL order. */
  hops: readonly Hop[];
  /** The Hop the Viewer points at, in the hop list or on the globe (FR-14). */
  highlightedHop: HopSelection | null;
  /** The Hop whose popup is open (FR-17). */
  selectedHop: HopSelection | null;
  /** The name servers the measurer asked (#92), whose Placed ones are drawn (#94); `null` until they arrive, or without one. */
  delegationPath: DelegationPath | null;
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
  /** Its Hop is highlighted, in the hop list or on the globe (FR-14). */
  highlighted: boolean;
  /** Its Hop's popup is open, so the popup is attached here (FR-17). */
  selected: boolean;
}

/**
 * An arc joining two consecutive markers. It is solid only between adjacent TTLs; over Hops that are
 * not Placed (Unplaced, Silent or Internal) it is dashed, with a label saying how many (FR-15).
 */
export interface GlobeArc {
  id: string;
  /** The ids of the markers at its ends. */
  fromId: string;
  toId: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  /** The Hops between the two markers that are not drawn. */
  hiddenHops: number;
  dashed: boolean;
  /** "N hops not shown", broken down by kind, on a dashed arc; `null` on a solid one. */
  label: string | null;
  faint: boolean;
}

/** The "N hops not shown" label of a dashed arc, halfway along its great circle. Takes no pointer events. */
export interface GlobeLabel {
  /** The id of the arc it labels. */
  id: string;
  text: string;
  lat: number;
  lng: number;
  faint: boolean;
}

/** A Hop in a shaded country's list, which the Viewer picks to open its popup (FR-17). */
export interface GlobeCountryHop {
  index: number;
  /** "Hop 4: 192.0.2.4". */
  label: string;
}

/**
 * A country shaded on the globe because Hops are located only to it (#45). The API has checked its
 * nearest edge against each Hop's round-trip time, so the Hops could be anywhere in it. The view turns
 * the code into a shape; a country with no shape at 110m is not shaded.
 */
export interface GlobeCountry {
  id: string;
  country: CountryCode;
  /** Its country-only Hops, in TTL order. */
  hops: GlobeCountryHop[];
  /** "Hop 2, 4–6: somewhere in Sweden (country only)". */
  label: string;
  /** Drawn faint until the Trace is `ready`. */
  faint: boolean;
  /** One of its Hops is highlighted, in the hop list or on the globe (FR-14). */
  highlighted: boolean;
  /** One of its Hops has its popup open, so the popup is attached here (FR-17). */
  selected: boolean;
}

/**
 * A name server on the Delegation Path that was Placed (#94): drawn still, apart from the Route. It is
 * not a Hop and no packet passes it, so it is no end of an arc and the Replay never visits it.
 */
export interface GlobeNameServer {
  id: string;
  lat: number;
  lng: number;
  /** The zone it serves, as the tag beside it reads: "example.com", ".com" or "root". */
  zone: string;
  /** "Name server for .com: a.gtld-servers.net, London, GB (approximate)". */
  label: string;
  /** Drawn faint until the Trace is `ready`. */
  faint: boolean;
}

export interface GlobeRoute {
  /** In Route order: the Origin, then Placed Hops in TTL order, the Destination last. */
  markers: GlobeMarker[];
  arcs: GlobeArc[];
  /** One for each dashed arc long enough to hold it, in Route order. */
  labels: GlobeLabel[];
  /** One for each country with country-only Hops, in the order of their first Hop. */
  countries: GlobeCountry[];
  /** The Placed name servers, from the root down to the Answer. */
  nameServers: GlobeNameServer[];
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

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** A Hop drawn as a marker, with its point. */
interface DrawnHop {
  hop: RespondingHop;
  point: GeoPoint;
  isDestination: boolean;
}

/**
 * The Hops drawn as markers: Responding Hops with a city-level point that passed the plausibility
 * check. The Destination can answer at several TTLs: only the first is drawn, so ids stay unique.
 */
function drawnHops(hops: readonly Hop[], destinationIp: string | null): DrawnHop[] {
  const drawn: DrawnHop[] = [];
  let destinationDrawn = false;
  for (const hop of hops) {
    if (hop.kind !== 'responding' || !hop.placement.placed || hop.location.point === null) continue;
    const isDestination = hop.ip === destinationIp;
    if (isDestination && destinationDrawn) continue;
    destinationDrawn ||= isDestination;
    drawn.push({ hop, point: hop.location.point, isDestination });
  }
  return drawn;
}

/** Maps the current Trace to globe markers and arcs. Pure: never guesses a position. */
export function toGlobeRoute({
  phase,
  origin,
  destinationIp,
  hops,
  highlightedHop,
  selectedHop,
  delegationPath,
}: GlobeRouteInput): GlobeRoute {
  const markers: GlobeMarker[] = [];
  const marks = (selection: HopSelection) => ({
    highlighted: highlightedHop === selection,
    selected: selectedHop === selection,
  });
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
      ...marks('origin'),
    });
  }
  const drawn = drawnHops(hops, destinationIp);
  // Only the Hops drawn set the scale: one that is not drawn can't wash out the colours.
  const largestAvgMs = Math.max(0, ...drawn.map(({ hop }) => hop.rtt.avgMs));
  for (const { hop, point: hopPoint, isDestination } of drawn) {
    markers.push({
      id: isDestination ? 'destination' : `hop-${hop.index}`,
      kind: isDestination ? 'destination' : 'hop',
      hopIndex: hop.index,
      lat: hopPoint.lat,
      lng: hopPoint.lng,
      colour: rttColour(hop.rtt.avgMs, largestAvgMs),
      faint,
      label: `${isDestination ? `Destination (Hop ${hop.index})` : `Hop ${hop.index}`}: ${locationText(hop.location)}`,
      ...marks(hop.index),
    });
  }
  const arcs = arcsBetween(markers, hops, faint);
  const countries = countryOnlyGroups(hops).map((country) => ({
    ...country,
    faint,
    highlighted: country.hops.some(({ index }) => highlightedHop === index),
    selected: country.hops.some(({ index }) => selectedHop === index),
  }));
  const nameServers = delegationPath === null ? [] : placedNameServers(delegationPath, faint);
  return { markers, arcs, labels: gapLabels(arcs), countries, nameServers };
}

/**
 * The name servers drawn: those the API Placed, which it never does for one given only as a hostname
 * or found anycast. Each is labelled with the zone it answered for, so two in one city still read apart.
 */
function placedNameServers({ referrals, answer }: DelegationPath, faint: boolean): GlobeNameServer[] {
  return [...referrals, answer].flatMap((reply, position) => {
    const point = reply.location.point;
    if (!reply.placement.placed || point === null) return [];
    const zone = zoneText(reply.zone);
    const label = `Name server for ${zone}: ${reply.server}, ${locationText(reply.location)}`;
    return [{ id: `name-server-${position}`, lat: point.lat, lng: point.lng, zone, label, faint }];
  });
}

/** "2, 4–6": runs of consecutive TTLs as a range, the others joined with commas. */
function indexRuns(indexes: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const index of indexes) {
    const last = runs.at(-1);
    if (last !== undefined && index === last[1] + 1) last[1] = index;
    else runs.push([index, index]);
  }
  return runs.map(([first, last]) => (first === last ? `${first}` : `${first}–${last}`)).join(', ');
}

/**
 * The Responding Hops that are country-only, grouped by country code. A code that is not ISO 3166-1
 * alpha-2 has no shape to shade, so its Hops are left to the hop list.
 */
function countryOnlyGroups(hops: readonly Hop[]): Pick<GlobeCountry, 'id' | 'country' | 'hops' | 'label'>[] {
  const byCountry = new Map<CountryCode, RespondingHop[]>();
  for (const hop of hops) {
    if (hop.kind !== 'responding' || hop.placement.placed || hop.placement.reason !== 'country-only') continue;
    const country = CountryCode.safeParse(hop.location.country);
    if (country.success) byCountry.set(country.data, [...(byCountry.get(country.data) ?? []), hop]);
  }
  return [...byCountry].map(([country, inCountry]) => ({
    id: `country-${country}`,
    country,
    hops: inCountry.map((hop) => ({ index: hop.index, label: `Hop ${hop.index}: ${hop.ip}` })),
    label: `Hop ${indexRuns(inCountry.map((hop) => hop.index))}: somewhere in ${countryName(country)} (country only)`,
  }));
}

/** What a marker selects: its Hop, or the Origin. */
export function selectionOf(marker: GlobeMarker): HopSelection {
  return marker.hopIndex ?? 'origin';
}

/** The Origin is TTL 0, before the first Hop. */
function ttl(marker: GlobeMarker): number {
  return marker.hopIndex ?? 0;
}

function arcsBetween(markers: readonly GlobeMarker[], hops: readonly Hop[], faint: boolean): GlobeArc[] {
  const arcs: GlobeArc[] = [];
  let from: GlobeMarker | null = null;
  for (const to of markers) {
    if (from !== null) arcs.push(arcBetween(from, to, hops, faint));
    from = to;
  }
  return arcs;
}

function arcBetween(from: GlobeMarker, to: GlobeMarker, hops: readonly Hop[], faint: boolean): GlobeArc {
  const hiddenHops = ttl(to) - ttl(from) - 1;
  const hidden = hops.filter((hop) => hop.index > ttl(from) && hop.index < ttl(to));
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
    label: hiddenHops > 0 ? hopsNotShownText(hiddenHops, hidden) : null,
    faint,
  };
}

/**
 * An arc shorter than this has no room for a label: it would sit on the markers at its ends. Its
 * hover tooltip still says what is not shown, and the hop list has every Hop.
 */
const SHORTEST_LABELLED_ARC_DEGREES = 3;

function gapLabels(arcs: readonly GlobeArc[]): GlobeLabel[] {
  return arcs.flatMap((arc) => {
    const start = { lat: arc.startLat, lng: arc.startLng };
    const end = { lat: arc.endLat, lng: arc.endLng };
    if (arc.label === null || greatCircleDegrees(start, end) < SHORTEST_LABELLED_ARC_DEGREES) return [];
    return [{ id: arc.id, text: arc.label, ...greatCircleMidpoint(start, end), faint: arc.faint }];
  });
}

/** The kinds of Hop not shown, in the glossary's words and the Trace Summary's order. */
const NOT_SHOWN_KINDS = [
  ['internal', (hop: Hop) => hop.kind === 'internal'],
  ['silent', (hop: Hop) => hop.kind === 'silent'],
  // Whatever the reason: not yet enriched, no city-level location, or implausible.
  ['unplaced', (hop: Hop) => hop.kind === 'responding' && !hop.placement.placed],
] as const;

/**
 * "7 hops not shown: 3 internal, 1 silent, 3 unplaced", or "2 hops not shown (unplaced)" for a gap of
 * one kind, so a gap of Hops that can never be placed doesn't look like a failure. `hidden` holds the
 * Hops received in the gap: until they account for every one, there is no breakdown to give.
 */
function hopsNotShownText(count: number, hidden: readonly Hop[]): string {
  const total = `${count} ${count === 1 ? 'hop' : 'hops'} not shown`;
  const kinds = NOT_SHOWN_KINDS.map(([name, isKind]) => [name, hidden.filter(isKind).length] as const).filter(
    ([, n]) => n > 0,
  );
  const counted = kinds.reduce((sum, [, n]) => sum + n, 0);
  const [only] = kinds;
  if (only === undefined || counted !== count) return total;
  if (kinds.length === 1) return `${total} (${only[0]})`;
  return `${total}: ${kinds.map(([name, n]) => `${n} ${name}`).join(', ')}`;
}

const RADIANS = Math.PI / 180;

/** The angle between two points at the centre of the Earth, in degrees. */
function greatCircleDegrees(a: GeoPoint, b: GeoPoint): number {
  const dLat = (b.lat - a.lat) * RADIANS;
  const dLng = (b.lng - a.lng) * RADIANS;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(dLng / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(h)))) / RADIANS;
}

function greatCircleMidpoint(a: GeoPoint, b: GeoPoint): GeoPoint {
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
