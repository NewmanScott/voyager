import type { Hop } from '@voyager/contracts';
import { isDiscovering, isRunning } from '../trace/client-phase';
import type { Lesson, ReadyLessonBase, WaitingLesson, WalkthroughTrace } from './walkthrough';

/**
 * The Lessons about the Route's shape (#63): the Hops that stay quiet, and the networks the Route
 * crosses. Both are measured by whoever traced the Route, so the caller passes that in.
 */

export interface SilentHopsLesson extends ReadyLessonBase {
  id: 'silent-hops';
  /** The first Silent or Internal Hop. */
  focusHop: number;
}

const SILENT_HEADING = 'Why some Hops stay quiet';

function countText(count: number, kind: string): string {
  return `${count} ${count === 1 ? 'was' : 'were'} ${kind}`;
}

export function silentHopsLesson(
  trace: WalkthroughTrace,
  measuredBy: string | null,
): SilentHopsLesson | WaitingLesson | null {
  const { hops, phase } = trace;
  const discovering = isDiscovering(phase);
  const quiet = hops.filter((hop) => hop.kind !== 'responding');
  const first = quiet[0];
  if (first === undefined) {
    return discovering
      ? { id: 'silent-hops', title: 'Silent hops', heading: SILENT_HEADING, status: 'waiting', reason: 'waiting for the Route' }
      : null;
  }
  const silent = quiet.filter((hop) => hop.kind === 'silent').length;
  const internal = quiet.length - silent;
  const counts = [silent > 0 ? countText(silent, 'Silent') : null, internal > 0 ? countText(internal, 'Internal') : null]
    .filter((part) => part !== null)
    .join(' and ');
  return {
    id: 'silent-hops',
    title: 'Silent hops',
    heading: SILENT_HEADING,
    status: 'ready',
    measuredBy,
    whatHappened: [
      discovering
        ? `Of the ${hopsCount(hops)} the Probe has found so far, ${counts}.`
        : `Of the ${hopsCount(hops)} the Probe found, ${counts}.`,
      ...[passedThrough(hops), discovering ? null : silentTail(hops), internalText(hops)].filter((text) => text !== null),
    ],
    howItWorks: SILENT_HOW_IT_WORKS,
    focusHop: first.index,
  };
}

/** The share of the Probe's packets a Hop left unanswered: all of them for a Silent Hop; `null` when none or not known. */
function lossOf(hop: Hop): number | null {
  if (hop.kind === 'silent') return 100;
  return hop.kind === 'responding' && hop.lossPercent !== null && hop.lossPercent > 0 ? hop.lossPercent : null;
}

/**
 * The first Hop with loss that a later Hop answered beyond: the evidence that its loss was only
 * unanswered packets, not traffic lost on the way. `null` when no Hop answered after the loss.
 */
function passedThrough(hops: readonly Hop[]): string | null {
  for (const [position, hop] of hops.entries()) {
    const loss = lossOf(hop);
    if (loss === null) continue;
    const beyond = hops.slice(position + 1).find((later) => later.kind === 'responding');
    if (beyond === undefined) return null;
    if (hop.kind === 'silent') {
      return `Hop ${hop.index} never answered, yet Hop ${beyond.index} beyond it did, so the packets passed through Hop ${hop.index}: it forwarded them without replying.`;
    }
    return `Hop ${hop.index} left ${loss} % of the Probe's packets unanswered, yet Hop ${beyond.index} beyond it answered, so the packets got through Hop ${hop.index}: it only replied to fewer of them.`;
  }
  return null;
}

/** Silent Hops at the end of a finished Route, with nothing answering after them. */
function silentTail(hops: readonly Hop[]): string | null {
  let count = 0;
  while (count < hops.length && hops[hops.length - 1 - count]?.kind === 'silent') count += 1;
  if (count === 0) return null;
  const which = count === 1 ? 'The last Hop never answered and no Hop after it did' : `The last ${count} Hops never answered and no Hop after them did`;
  return `${which}, so traceroute cannot tell whether the packets were dropped there or only went unanswered.`;
}

function internalText(hops: readonly Hop[]): string | null {
  const indexes = hops.filter((hop) => hop.kind === 'internal').map((hop) => hop.index);
  if (indexes.length === 0) return null;
  if (indexes.length === 1) {
    return `Hop ${indexes[0]} has a private address, used only inside one network, so Voyager hides it and shows only its round-trip time.`;
  }
  return `Hops ${listText(indexes.map(String))} have private addresses, used only inside one network, so Voyager hides them and shows only their round-trip times.`;
}

/** "1", "1 and 2", "1, 2 and 3". */
function listText(items: readonly string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

const SILENT_HOW_IT_WORKS = [
  'A Hop answers traceroute with an ICMP "time exceeded" message, and that is extra work. Forwarding packets is done by fast dedicated hardware, but writing a reply falls to the Hop\'s much slower general-purpose processor, so many networks limit how many replies a Hop sends each second, or filter them out altogether. A Hop that is busy, rate-limited or filtered shows as Silent, or with loss, while it still forwards every packet passing through.',
  'That is why loss at one Hop in the middle of a Route usually means nothing when the Hops after it answer: the packets plainly got through. Loss matters when it starts at one Hop and carries on at every Hop after it, the Destination included.',
  'An Internal Hop has an address from a private or reserved range, such as 10.0.0.0/8, 192.168.0.0/16 or 100.64.0.0/10. These are used only inside a home, an office or a provider\'s network, and mean nothing on the public internet. Voyager hides them, and as they cannot be looked up, they are never placed on the globe.',
];

function hopsCount(hops: readonly Hop[]): string {
  return hops.length === 1 ? '1 Hop' : `${hops.length} Hops`;
}

/** One network on the Route: where it starts, and its name. */
export interface RouteNetwork {
  /** The first Hop in it. */
  hop: number;
  /** "Organisation (AS123)", or "AS123" when the organisation is not known. */
  name: string;
}

export interface NetworksLesson extends ReadyLessonBase {
  id: 'networks';
  /** The networks the Route passed through, in order: the first answering one, then each it crossed into. */
  networks: RouteNetwork[];
  /** The first Hop where the ASN changes; `null` when the Route stays in one network. */
  focusHop: number | null;
}

const NETWORKS_HEADING = 'A network of networks';

const NETWORKS_HOW_IT_WORKS = [
  'The internet is not one network but tens of thousands of them. Each is an autonomous system (AS), run by one organisation and known by its number, the ASN: a home or mobile provider, a long-distance carrier, a cloud, a content network. Each AS announces which addresses it can reach using the Border Gateway Protocol (BGP), and its neighbours pass those announcements on.',
  'Where two networks meet, at a private link or an internet exchange, one hands the packets to the other: as peers who swap traffic for free, or as a customer paying a carrier for transit. Each AS picks the next network by its own routing policy and business agreements, so a Route follows those agreements, not the shortest line on the map.',
  "Voyager looks up each Responding Hop's ASN and owner in GeoLite2 ASN, a database built from those announcements. Silent and Internal Hops have no address to look up, so a crossing is counted only between Hops whose network is known.",
];

function networkName(asn: number, organisation: string | null): string {
  return organisation === null ? `AS${asn}` : `${organisation} (AS${asn})`;
}

/** The networks a Route passed through, compared by ASN only, across Responding Hops with a known ASN. */
function routeNetworks(hops: readonly Hop[]): RouteNetwork[] {
  const networks: RouteNetwork[] = [];
  let current: number | null = null;
  for (const hop of hops) {
    if (hop.kind !== 'responding' || hop.network.asn === null || hop.network.asn === current) continue;
    current = hop.network.asn;
    networks.push({ hop: hop.index, name: networkName(current, hop.network.organisation) });
  }
  return networks;
}

function crossingsText(crossings: readonly RouteNetwork[]): string {
  const times = crossings.length === 1 ? 'once' : `${crossings.length} times`;
  return `handed from one to the next ${times}: ${listText(crossings.map(({ hop }) => `at Hop ${hop}`))}.`;
}

export function networksLesson(trace: WalkthroughTrace, measuredBy: string | null): NetworksLesson | WaitingLesson | null {
  if (isRunning(trace.phase)) {
    return { id: 'networks', title: 'Networks', heading: NETWORKS_HEADING, status: 'waiting', reason: 'waiting for network names' };
  }
  const networks = routeNetworks(trace.hops);
  const [first, ...crossings] = networks;
  if (first === undefined) return null;
  return {
    id: 'networks',
    title: 'Networks',
    heading: NETWORKS_HEADING,
    status: 'ready',
    measuredBy,
    whatHappened: [
      crossings.length === 0
        ? `Every answering Hop with a known network belonged to one network: ${first.name}.`
        : `The Route passed through ${networks.length} networks, ${crossingsText(crossings)}`,
    ],
    howItWorks: NETWORKS_HOW_IT_WORKS,
    networks,
    focusHop: crossings[0]?.hop ?? null,
  };
}

/** An "Explain" link on a hop row: the Lesson it opens, and its text. */
export interface HopExplanation {
  lesson: 'silent-hops' | 'networks';
  label: string;
}

/**
 * The hop rows with an "Explain" link, by Hop index: Silent and Internal Hops open the Silent hops
 * Lesson, and each Hop where the ASN changes opens Networks; only when that Lesson is ready. Ordinary
 * rows have none, so the hop list stays uncluttered.
 */
export function hopExplanations(lessons: readonly Lesson[], hops: readonly Hop[]): ReadonlyMap<number, HopExplanation> {
  const links = new Map<number, HopExplanation>();
  if (lessons.some((lesson) => lesson.id === 'silent-hops' && lesson.status === 'ready')) {
    for (const hop of hops) {
      if (hop.kind === 'responding') continue;
      links.set(hop.index, { lesson: 'silent-hops', label: `Explain ${hop.kind} hops` });
    }
  }
  const networks = lessons.find((lesson): lesson is NetworksLesson => lesson.id === 'networks' && lesson.status === 'ready');
  if (networks !== undefined) {
    for (const { hop } of networks.networks.slice(1)) {
      links.set(hop, { lesson: 'networks', label: 'Explain the network change' });
    }
  }
  return new Map([...links].sort(([a], [b]) => a - b));
}
