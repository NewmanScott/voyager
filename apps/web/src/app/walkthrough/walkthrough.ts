import { type Hop, type Origin, type Target, type Trace, checkTargetUrl } from '@voyager/contracts';
import type { ClientPhase } from '../trace/trace-store';

/**
 * What the Walkthrough reads: a Trace snapshot, live or finished. The Phase is the client's, and the
 * Target is `null` until the API has accepted it.
 */
export type WalkthroughTrace = Pick<Trace, 'dns' | 'destination' | 'origin' | 'summary'> & {
  phase: ClientPhase;
  target: Target | null;
  hops: readonly Hop[];
};

export type LessonId = 'url' | 'path';

/** One part of the Target's URL and what it is for. */
export interface UrlPart {
  label: string;
  value: string;
  note: string;
}

interface LessonBase {
  id: LessonId;
  /** The Lesson's name on the rail. */
  title: string;
  /** The Lesson's heading in the panel. */
  heading: string;
}

export interface ReadyLesson extends LessonBase {
  status: 'ready';
  measuredBy: string | null;
  whatHappened: string[];
  howItWorks: string[];
  focusHop: number | null;
  urlParts: UrlPart[] | null;
}

export interface WaitingLesson extends LessonBase {
  status: 'waiting';
  reason: string;
}

export type Lesson = ReadyLesson | WaitingLesson;

const SCHEME_NOTES: Record<Target['scheme'], string> = {
  https: 'How to connect: HTTP inside an encrypted TLS connection, on port 443.',
  http: 'How to connect: plain HTTP with no encryption, on port 80.',
};

const URL_HOW_IT_WORKS = [
  'A URL is used in three moments. First the hostname: packets on the internet are addressed by IP address, not by name, so the name is turned into an address before anything is sent. Then the scheme decides how to connect: https opens a TCP connection to port 443 and a TLS handshake that encrypts everything after it; http opens port 80 with no encryption. Only then is the HTTP request sent, and the path travels inside it.',
];

function urlLesson(target: Target): ReadyLesson {
  const ipLiteral = isIpLiteral(target);
  const url = new URL(target.url);
  const path = `${url.pathname}${url.search}`;
  const lookup = ipLiteral
    ? `${target.hostname} is already an IP address, so no DNS lookup was needed: the Probe traced it directly.`
    : `DNS looks up ${target.hostname} to find the IP address to send packets to.`;
  return {
    id: 'url',
    title: 'URL',
    heading: 'What the URL asks for',
    status: 'ready',
    measuredBy: null,
    whatHappened: [lookup, `The path, ${path}, is sent only once a connection is open, inside the HTTP request. DNS never sees it.`],
    howItWorks: URL_HOW_IT_WORKS,
    focusHop: null,
    urlParts: [
      { label: 'Scheme', value: target.scheme, note: SCHEME_NOTES[target.scheme] },
      ipLiteral
        ? { label: 'IP address', value: target.hostname, note: 'Already an address: nothing to look up.' }
        : { label: 'Hostname', value: target.hostname, note: 'The name DNS turns into an IP address.' },
      { label: 'Path', value: path, note: 'Which page to ask for, carried by the HTTP request.' },
    ],
  };
}

const RUNNING: readonly ClientPhase[] = ['submitting', 'resolving', 'tracing', 'enriching'];
/** Hops may still arrive: the Route is not complete yet. */
const DISCOVERING: readonly ClientPhase[] = ['submitting', 'resolving', 'tracing'];

function isIpLiteral(target: Target): boolean {
  // The Target passed these rules to get here; they say whether its hostname is an IPv4 literal.
  const checked = checkTargetUrl(target.url, { apiHostname: null });
  return checked.ok && checked.ipv4Literal;
}

/** The IP being traced: picked by DNS, or the IP-literal Target itself; `null` until known. */
function destinationIp({ dns, destination, target }: WalkthroughTrace): string | null {
  if (dns !== null) return dns.destinationIp;
  if (destination !== null) return destination.ip;
  return target !== null && isIpLiteral(target) ? target.hostname : null;
}

function hopsText(count: number): string {
  return count === 1 ? '1 Hop' : `${count} Hops`;
}

/** Who measured a Lesson's numbers on the Route: the Origin, a Probe or the Voyager server tracing itself. */
function measuredByOrigin(origin: Origin | null): string {
  if (origin === null) return 'Measured by the Probe';
  return origin.kind === 'server' ? `Measured by the Voyager server: ${origin.label}` : `Measured by the Probe: ${origin.label}`;
}

const PATH_HEADING = 'How traceroute finds the path';

const PATH_HOW_IT_WORKS = [
  'Every IP packet carries a time to live (TTL): a count that each Hop forwarding the packet lowers by one. When it reaches zero, that Hop drops the packet and usually sends back an ICMP "time exceeded" message from its own address.',
  'Traceroute uses this on purpose. It sends packets with a TTL of 1, then 2, then 3, and so on, so each round of answers comes from one Hop further along, with how long the round trip took. It stops when the Destination itself answers, or when it gives up. A Hop that never sends the message is listed as Silent: it still forwarded the packets, it just did not reply.',
];

function pathLesson(trace: WalkthroughTrace): Lesson | null {
  const { hops, phase } = trace;
  const last = hops.at(-1);
  if (last === undefined) {
    return RUNNING.includes(phase)
      ? { id: 'path', title: 'Path', heading: PATH_HEADING, status: 'waiting', reason: 'waiting for the Route' }
      : null;
  }
  const ip = destinationIp(trace);
  const to = ip === null ? 'the Destination' : ip;
  const discovering = DISCOVERING.includes(phase);
  const destinationHop = ip === null ? undefined : hops.find((hop) => hop.kind === 'responding' && hop.ip === ip);
  const found = discovering
    ? `So far the Probe has found ${hopsText(hops.length)} on the way to ${to}.`
    : `The Probe found ${hopsText(hops.length)} on the way to ${to}.`;
  const ending =
    destinationHop !== undefined
      ? `The Destination answered at Hop ${destinationHop.index}.`
      : discovering
        ? null
        : `The Destination did not answer, so the Route ends at Hop ${last.index}, short of it.`;
  return {
    id: 'path',
    title: 'Path',
    heading: PATH_HEADING,
    status: 'ready',
    measuredBy: measuredByOrigin(trace.origin),
    whatHappened: [ending === null ? found : `${found} ${ending}`],
    howItWorks: PATH_HOW_IT_WORKS,
    focusHop: destinationHop?.index ?? null,
    urlParts: null,
  };
}

/** The Lessons of a Trace's Walkthrough, in cycle order; empty when it has none (#59). */
export function walkthrough(trace: WalkthroughTrace): Lesson[] {
  if (trace.target === null) return [];
  return [urlLesson(trace.target), pathLesson(trace)].filter((lesson) => lesson !== null);
}

/**
 * The ready Lesson after (`1`) or before (`-1`) the one with `id`, skipping any still waiting; `null`
 * at either end.
 */
export function nextReadyLesson(lessons: readonly Lesson[], id: LessonId, direction: 1 | -1): ReadyLesson | null {
  const ordered = direction === 1 ? lessons : [...lessons].reverse();
  const after = ordered.slice(ordered.findIndex((lesson) => lesson.id === id) + 1);
  return after.find((lesson) => lesson.status === 'ready') ?? null;
}
