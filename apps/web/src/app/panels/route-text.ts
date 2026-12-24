import {
  CountryCode,
  type Destination,
  type GeoLocation,
  type Hop,
  type NetworkInfo,
  type Origin,
  type Placement,
  type PlacementSource,
  type Rtt,
  type TraceSummary,
  type Warning,
} from '@voyager/contracts';
import { countryNameInSentence } from '../core/country-name';
import type { HopSelection } from '../trace/selection';

/** One row of the hop list, as text. */
export interface HopRow {
  index: number;
  kind: Hop['kind'];
  address: string;
  hostname: string;
  /** ASN and network owner, from Enrichment. */
  network: string;
  /** City and country, always labelled approximate (FR-18). */
  location: string;
  /** Why a Responding Hop is not drawn on the globe (FR-13); `null` when it is, or is not yet enriched. */
  unplacedReason: string | null;
  /** Where a Placed Hop's location came from, such as "Location: RIPE IPmap"; `null` for any other Hop. */
  locationSource: string | null;
  rtt: string;
  loss: string;
}

const NONE = '—';

function formatMs(value: number): string {
  return `${value} ms`;
}

function formatPercent(value: number | null): string {
  return value === null ? NONE : `${value} %`;
}

function networkText({ asn, organisation }: NetworkInfo): string {
  const parts = [asn === null ? null : `AS${asn}`, organisation].filter((part) => part !== null);
  return parts.length === 0 ? NONE : parts.join(' ');
}

/** City and country, labelled approximate (FR-18), or a dash when neither is known. */
export function locationText({ city, country }: GeoLocation): string {
  const place = [city, country].filter((part) => part !== null).join(', ');
  return place === '' ? NONE : `${place} (approximate)`;
}

const UNPLACED_REASONS = {
  pending: null,
  'no-location': 'Not placed: no location',
  'country-only': 'Not placed: country only',
  implausible: 'Not placed: implausible location for its round-trip time',
  anycast: 'Not placed: anycast',
} as const;

function unplacedReasonText(placement: Placement): string | null {
  return placement.placed ? null : UNPLACED_REASONS[placement.reason];
}

/** An anycast address is announced from many places at once, so no one city is shown for it. */
const ANYCAST = 'Anycast: served from many locations';

const PLACEMENT_SOURCES: Record<PlacementSource, string> = {
  ipmap: 'Location: RIPE IPmap',
  hostname: 'Location: hostname',
  geolite2: 'Location: GeoLite2',
};

/** Which source placed a Hop (#41); `null` for a Hop that is not placed. */
function locationSourceText(placement: Placement): string | null {
  return placement.placed ? PLACEMENT_SOURCES[placement.source] : null;
}

/** A Responding Hop's location, once Enrichment has had its say. */
function hopLocationText(hop: Extract<Hop, { kind: 'responding' }>): string {
  if (!hop.enriched) return 'Not located yet';
  if (!hop.placement.placed && hop.placement.reason === 'anycast') return ANYCAST;
  return locationText(hop.location);
}

/** FR-12: an Internal Hop shows only its latency; a Silent Hop has no address and no RTT. */
export function toHopRow(hop: Hop): HopRow {
  switch (hop.kind) {
    case 'responding':
      return {
        index: hop.index,
        kind: hop.kind,
        address: hop.ip,
        hostname: hop.hostname ?? NONE,
        network: networkText(hop.network),
        location: hopLocationText(hop),
        unplacedReason: unplacedReasonText(hop.placement),
        locationSource: locationSourceText(hop.placement),
        rtt: formatMs(hop.rtt.avgMs),
        loss: formatPercent(hop.lossPercent),
      };
    case 'silent':
      return {
        index: hop.index,
        kind: hop.kind,
        address: 'No response',
        hostname: NONE,
        network: NONE,
        location: NONE,
        unplacedReason: null,
        locationSource: null,
        rtt: NONE,
        loss: formatPercent(hop.lossPercent),
      };
    case 'internal':
      return {
        index: hop.index,
        kind: hop.kind,
        address: 'Internal hop',
        hostname: NONE,
        network: NONE,
        location: NONE,
        unplacedReason: null,
        locationSource: null,
        rtt: hop.rtt === null ? NONE : formatMs(hop.rtt.avgMs),
        loss: NONE,
      };
  }
}

/** The text of a popup (FR-17): what one Hop, or the Origin, is. */
export interface HopDetails {
  /** The popup's accessible name: "Hop 5", or "Origin". */
  name: string;
  /** Its heading, which also says when the Hop is the Destination. */
  title: string;
  fields: readonly { label: string; value: string }[];
  /** Where its location came from, such as "Location: RIPE IPmap"; `null` unless it is a Placed Hop. */
  source: string | null;
  /** Why it is not on the globe; `null` when it is, or before Enrichment has had its say. */
  reason: string | null;
}

/** Why a Hop is not on the globe: a Silent or Internal Hop never is, an Unplaced Hop says why (FR-13). */
function notOnGlobeReason(hop: Hop): string | null {
  switch (hop.kind) {
    case 'responding':
      return unplacedReasonText(hop.placement);
    case 'silent':
      return 'Silent: did not answer';
    case 'internal':
      return 'Internal: a private or reserved address, so it has no location';
  }
}

function rttRangeText(rtt: Rtt | null): string {
  return rtt === null ? NONE : `${rtt.minMs} / ${rtt.avgMs} / ${rtt.maxMs} ms`;
}

/** A Hop's popup: the fields of its row (FR-12), its RTT min/avg/max and why it is not on the globe. */
export function hopDetails(hop: Hop, destinationIp: string | null): HopDetails {
  const row = toHopRow(hop);
  const name = `Hop ${hop.index}`;
  const isDestination = hop.kind === 'responding' && hop.ip === destinationIp;
  return {
    name,
    title: isDestination ? `Destination (${name})` : name,
    fields: [
      { label: 'Address', value: row.address },
      { label: 'Hostname', value: row.hostname },
      { label: 'Network', value: row.network },
      { label: 'Location', value: row.location },
      { label: 'RTT min / avg / max', value: rttRangeText(hop.kind === 'silent' ? null : hop.rtt) },
      { label: 'Loss', value: row.loss },
    ],
    source: row.locationSource,
    reason: notOnGlobeReason(hop),
  };
}

/** The Origin's popup: the Probe the Trace was measured from, its network and approximate location. */
export function originDetails({ label, network, location }: Origin): HopDetails {
  return {
    name: 'Origin',
    title: 'Origin',
    fields: [
      { label: 'Probe', value: label },
      { label: 'Network', value: networkText(network) },
      { label: 'Location', value: locationText(location) },
    ],
    source: null,
    reason: null,
  };
}

/** Why a Probe in the Viewer's country: the only use of it, said where the Probe is named (#86, security.md §9). */
const VIEWER_COUNTRY_USE =
  'Voyager looks your country up on its own server, uses it only to choose the Probe, and never stores it.';

/**
 * Where the Trace was measured from, and why there: the Viewer's country, or the default location when
 * `PROBE_LOCATION_FALLBACK` says the country had no Probe or wasn't known (#86).
 */
export function originStatementText(origin: Origin, warnings: readonly Warning[]): string {
  if (origin.kind === 'server') return `Measured from Voyager's own server (${origin.label}).`;
  const code = CountryCode.safeParse(origin.location.country);
  const probe = code.success ? `a Probe in ${countryNameInSentence(code.data)}` : origin.label;
  if (warnings.some((warning) => warning.code === 'PROBE_LOCATION_FALLBACK')) {
    return (
      `Measured from ${probe}, Voyager's default location, because your country had no Probe ` +
      "or couldn't be told from your IP address."
    );
  }
  const why = code.success ? 'the country your IP address is in' : 'chosen by the country your IP address is in';
  return `Measured from ${probe}, ${why}. ${VIEWER_COUNTRY_USE}`;
}

/** What a popup is read from: the parts of the current Trace a selection can name. */
export interface SelectableTrace {
  origin: Origin | null;
  hops: readonly Hop[];
  /** So the popup can title the Hop that is the Destination. */
  destinationIp: string | null;
}

/** The popup of the selected Hop or the Origin (FR-17); `null` when nothing is selected, or it isn't in the Trace. */
export function selectionDetails(selection: HopSelection | null, { origin, hops, destinationIp }: SelectableTrace): HopDetails | null {
  if (selection === 'origin') return origin === null ? null : originDetails(origin);
  const hop = hops.find((candidate) => candidate.index === selection);
  return hop === undefined ? null : hopDetails(hop, destinationIp);
}

/** The Trace Summary's Hop counts by kind (FR-10). */
export function hopCountText({ hopCount }: TraceSummary): string {
  const { total, responding, silent, internal } = hopCount;
  return `${total} ${total === 1 ? 'Hop' : 'Hops'}: ${responding} responding, ${silent} silent, ${internal} internal`;
}

/**
 * The Trace Summary's total RTT, or `null` if no Hop responded. "To destination" only when the
 * Destination answered: otherwise it's the RTT at the last Responding Hop.
 */
export function totalRttText({ totalRttMs, destinationReached }: TraceSummary): string | null {
  if (totalRttMs === null) return null;
  return destinationReached
    ? `Total RTT to destination: ${formatMs(totalRttMs)}`
    : `Total RTT at the last responding Hop: ${formatMs(totalRttMs)}`;
}

/** The Destination's ASN and network owner, from Enrichment (FR-10). */
export function destinationNetworkText({ network }: Destination): string {
  return `Destination network: ${networkText(network)}`;
}

/** The Destination's city and country, labelled approximate (FR-10, FR-18), or that it is anycast (#41). */
export function destinationLocationText({ location, anycast }: Destination): string {
  return `Destination location: ${anycast ? ANYCAST : locationText(location)}`;
}

/** One chip of the Hop strip (#70): the Origin, or a Hop, as short text. */
export interface RouteChip {
  selection: HopSelection;
  /** "Origin" or "Hop 5". */
  label: string;
  /** A Responding Hop's or the Origin's place; "No response" or "Internal hop" for a quiet Hop. */
  place: string;
  /** Average RTT, or `null` where there is none (the Origin, a Silent Hop). */
  rtt: string | null;
  quiet: boolean;
  destination: boolean;
}

/** City and country, short: the chip has no room for "(approximate)", which the globe's caption says. */
function shortPlace({ city, country }: GeoLocation): string | null {
  const place = [city, country].filter((part) => part !== null).join(', ');
  return place === '' ? null : place;
}

function chipPlace(hop: Hop): string {
  switch (hop.kind) {
    case 'responding':
      if (!hop.enriched) return 'Not located yet';
      if (!hop.placement.placed && hop.placement.reason === 'anycast') return 'Anycast';
      return shortPlace(hop.location) ?? 'No location';
    case 'silent':
      return 'No response';
    case 'internal':
      return 'Internal hop';
  }
}

/**
 * What a Hop is, in a word or two, for the Hops tab (#107): where it is, or why it is not on the
 * globe; anycast is its own answer, as it is in many places.
 */
export function hopWhatText(hop: Hop): string {
  if (hop.kind === 'responding' && hop.enriched && !hop.placement.placed && hop.placement.reason !== 'anycast') {
    return unplacedReasonText(hop.placement) ?? chipPlace(hop);
  }
  return chipPlace(hop);
}

/** The Origin's chip: the Probe's place. */
export function originChip({ location }: Origin): RouteChip {
  const place = shortPlace(location) ?? 'No location';
  return { selection: 'origin', label: 'Origin', place, rtt: null, quiet: false, destination: false };
}

/** A Hop's chip: its number, place or quiet label, and average RTT; the Destination marked. */
export function hopChip(hop: Hop, destinationIp: string | null): RouteChip {
  return {
    selection: hop.index,
    label: `Hop ${hop.index}`,
    place: chipPlace(hop),
    rtt: hop.kind === 'silent' || hop.rtt === null ? null : formatMs(hop.rtt.avgMs),
    quiet: hop.kind !== 'responding',
    destination: hop.kind === 'responding' && hop.ip === destinationIp,
  };
}

/** A DNS zone as read aloud: the root is "root", a top-level domain keeps its dot, "com." becomes ".com". */
export function zoneText(zone: string): string {
  const name = zone.replace(/\.$/, '');
  if (name === '') return 'root';
  return name.includes('.') ? name : `.${name}`;
}
