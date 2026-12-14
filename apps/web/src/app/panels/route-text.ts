import type { Destination, GeoLocation, Hop, NetworkInfo, Origin, Placement, Rtt, TraceSummary } from '@voyager/contracts';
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
} as const;

function unplacedReasonText(placement: Placement): string | null {
  return placement.placed ? null : UNPLACED_REASONS[placement.reason];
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
        location: hop.enriched ? locationText(hop.location) : 'Not located yet',
        unplacedReason: unplacedReasonText(hop.placement),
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
    reason: null,
  };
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

/** The Destination's city and country, labelled approximate (FR-10, FR-18). */
export function destinationLocationText({ location }: Destination): string {
  return `Destination location: ${locationText(location)}`;
}
