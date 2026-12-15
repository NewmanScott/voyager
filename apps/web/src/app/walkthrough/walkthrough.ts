import type { DnsResult, Hop, Origin, Target, Trace } from '@voyager/contracts';
import { type ClientPhase, isRunning } from '../trace/client-phase';
import type { DestinationView } from '../trace/trace-store';

/**
 * What the Walkthrough reads: a Trace snapshot, live or finished. The Phase is the client's, the
 * Target is `null` until the API has accepted it, and the Destination is TraceStore's: the DNS pick
 * or the IP-literal Target, `null` until known.
 */
export type WalkthroughTrace = Pick<Trace, 'dns' | 'origin' | 'summary'> & {
  phase: ClientPhase;
  target: Target | null;
  destination: DestinationView | null;
  hops: readonly Hop[];
};

export type LessonId = 'url' | 'dns' | 'path';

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

/** What every ready Lesson has, whatever it is about. */
interface ReadyLessonBase extends LessonBase {
  status: 'ready';
  /** Who measured its numbers; `null` when it has none, or before the Origin is known. */
  measuredBy: string | null;
  whatHappened: string[];
  howItWorks: string[];
}

export interface UrlLesson extends ReadyLessonBase {
  id: 'url';
  /** The Target's URL, part by part. */
  parts: UrlPart[];
}

export interface PathLesson extends ReadyLessonBase {
  id: 'path';
  /** The Hop opening the Lesson focuses: the Destination Hop once it answered, else none. */
  focusHop: number | null;
}

/** One row of the DNS answer: the name, an alias, or an address with its TTL. */
export interface DnsRow {
  label: string;
  value: string;
  note: string;
  /** The A record picked as the Destination. */
  destination: boolean;
}

export interface DnsLesson extends ReadyLessonBase {
  id: 'dns';
  /** The hostname, each alias in chain order, then every address found. */
  records: DnsRow[];
}

/** A Lesson with its data, keyed on its id: each kind carries its own fields. */
export type ReadyLesson = UrlLesson | DnsLesson | PathLesson;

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

function urlLesson(target: Target, destination: DestinationView | null): UrlLesson {
  const ipLiteral = destination?.foundBy === 'ipLiteral';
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
    parts: [
      { label: 'Scheme', value: target.scheme, note: SCHEME_NOTES[target.scheme] },
      ipLiteral
        ? { label: 'IP address', value: target.hostname, note: 'Already an address: nothing to look up.' }
        : { label: 'Hostname', value: target.hostname, note: 'The name DNS turns into an IP address.' },
      { label: 'Path', value: path, note: 'Which page to ask for, carried by the HTTP request.' },
    ],
  };
}

const DNS_TITLE = 'DNS';
const DNS_HEADING = 'How the name became an address';

const DNS_HOW_IT_WORKS = [
  'DNS, the Domain Name System, turns names into IP addresses. A resolver asks on your behalf: it starts at the servers for the end of the name (such as .com) and is referred, one level at a time, to the servers responsible for the name itself. It keeps the answers it gets, so the next question for the same name is quicker.',
  'An A record holds an IPv4 address and an AAAA record an IPv6 one. A CNAME record says a name is an alias for another name, whose records are then looked up instead: sites often point their name at a CDN (a content delivery network) this way, which can answer with an address near whoever asked. A name can have several A records, to share the load between machines.',
  'Each answer carries a TTL (time to live) in seconds: how long a resolver may keep it before asking again. It is not the TTL of a packet, the Hop count that traceroute uses to find the Route.',
];

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function ttlNote(ttl: number | null): string {
  return ttl === null ? '' : `, TTL ${ttl} s`;
}

function dnsRows(hostname: string, dns: DnsResult): DnsRow[] {
  const rows: DnsRow[] = [{ label: 'Name', value: hostname, note: 'The hostname from the URL.', destination: false }];
  let alias = hostname;
  for (const record of dns.records) {
    if (record.type === 'CNAME') {
      rows.push({ label: 'CNAME', value: record.value, note: `${alias} is an alias for this name.`, destination: false });
      alias = record.value;
    } else if (record.type === 'A') {
      const destination = record.value === dns.destinationIp;
      const note = `IPv4 address${ttlNote(record.ttl)}.${destination ? ' The Destination: the address traced.' : ''}`;
      rows.push({ label: 'A', value: record.value, note, destination });
    } else {
      const note = `IPv6 address${ttlNote(record.ttl)}. Not traced: Voyager traces IPv4 only.`;
      rows.push({ label: 'AAAA', value: record.value, note, destination: false });
    }
  }
  return rows;
}

function aliasText(hostname: string, aliases: readonly string[]): string | null {
  const [first, ...rest] = aliases;
  if (first === undefined) return null;
  const chain = [`${hostname} is an alias (a CNAME record) for ${first}`, ...rest.map((name) => `which is an alias for ${name}`)];
  const last = aliases.at(-1) ?? first;
  return `${chain.join(', ')}, so DNS followed the ${aliases.length === 1 ? 'alias' : 'aliases'} to ${last} for the addresses.`;
}

function addressesText(dns: DnsResult): string {
  const a = dns.records.filter((record) => record.type === 'A').length;
  const aaaa = dns.records.filter((record) => record.type === 'AAAA').length;
  const found = [
    a === 1 ? '1 IPv4 address (an A record)' : `${a} IPv4 addresses (A records)`,
    ...(aaaa === 0 ? [] : [aaaa === 1 ? '1 IPv6 address (an AAAA record)' : `${aaaa} IPv6 addresses (AAAA records)`]),
  ].join(' and ');
  const picked =
    a === 1
      ? `: ${dns.destinationIp} became the Destination.`
      : `. Voyager traces one IPv4 address, the first it may trace: ${dns.destinationIp} became the Destination.`;
  return `It found ${found}${picked}`;
}

/** The lookup time, its number kept on one line with its unit. */
function lookupTime(durationMs: number): string {
  return durationMs < 0.5 ? 'under 1\u00a0ms' : `${Math.round(durationMs)}\u00a0ms`;
}

function dnsLesson(trace: WalkthroughTrace): Lesson | null {
  const { dns, target } = trace;
  if (target === null || trace.destination?.foundBy === 'ipLiteral') return null;
  if (dns === null) {
    return isRunning(trace.phase)
      ? { id: 'dns', title: DNS_TITLE, heading: DNS_HEADING, status: 'waiting', reason: 'waiting for the DNS lookup' }
      : null;
  }
  const aliases = dns.records.filter((record) => record.type === 'CNAME').map((record) => record.value);
  const ttl = dns.records.find((record) => record.type === 'A' && record.value === dns.destinationIp)?.ttl ?? null;
  const asker =
    trace.origin?.kind === 'server'
      ? 'The Voyager server both asked DNS and traced the Route.'
      : 'The Voyager server asked, not the Probe that traces the Route. DNS can answer differently depending on where the question comes from, so a Probe elsewhere could have been given a different address.';
  const whatHappened = [
    `The Voyager server asked DNS for ${target.hostname} and had the answer in ${lookupTime(dns.durationMs)}.`,
    aliasText(target.hostname, aliases),
    addressesText(dns),
    ttl === null
      ? null
      : `The answer for ${dns.destinationIp} came with a TTL of ${plural(ttl, 'second', 'seconds')}: resolvers may reuse it for that long before asking DNS again.`,
    asker,
  ].filter((paragraph) => paragraph !== null);
  return {
    id: 'dns',
    title: DNS_TITLE,
    heading: DNS_HEADING,
    status: 'ready',
    measuredBy: `Looked up by the Voyager server: ${dns.resolver}`,
    whatHappened,
    howItWorks: DNS_HOW_IT_WORKS,
    records: dnsRows(target.hostname, dns),
  };
}

/** Hops may still arrive: the Route is not complete yet. */
const DISCOVERING: readonly ClientPhase[] = ['submitting', 'resolving', 'tracing'];

function hopsText(count: number): string {
  return count === 1 ? '1 Hop' : `${count} Hops`;
}

/**
 * Who measured a Lesson's numbers on the Route: a Probe, or the Voyager server tracing itself. Until
 * the Origin is known, nobody is named: the claim waits for the measurement.
 */
function measuredByOrigin(origin: Origin | null): string | null {
  if (origin === null) return null;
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
    return isRunning(phase)
      ? { id: 'path', title: 'Path', heading: PATH_HEADING, status: 'waiting', reason: 'waiting for the Route' }
      : null;
  }
  const ip = trace.destination?.ip ?? null;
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
  };
}

/** The Lessons of a Trace's Walkthrough, in cycle order; empty when it has none (#59). */
export function walkthrough(trace: WalkthroughTrace): Lesson[] {
  if (trace.target === null) return [];
  return [urlLesson(trace.target, trace.destination), dnsLesson(trace), pathLesson(trace)].filter((lesson) => lesson !== null);
}

/** The Hop a Lesson opens, the way a click on it would; `null` for a Lesson about no one Hop. */
export function lessonHop(lesson: ReadyLesson): number | null {
  return lesson.id === 'path' ? lesson.focusHop : null;
}

/** What the Lesson helpers need of a Lesson: its id and whether it is ready. */
type Listed = { id: string; status: 'ready' } | { id: string; status: 'waiting' };
type Ready<L extends Listed> = Extract<L, { status: 'ready' }>;

function isReady<L extends Listed>(lesson: L): lesson is Ready<L> {
  return lesson.status === 'ready';
}

/** The first ready Lesson, where the Walkthrough opens; `null` while none is. */
export function firstReadyLesson<L extends Listed>(lessons: readonly L[]): Ready<L> | null {
  return lessons.find(isReady) ?? null;
}

/** The Lesson with `id`, if it is listed and ready; otherwise `null`. */
export function readyLesson<L extends Listed>(lessons: readonly L[], id: L['id']): Ready<L> | null {
  return lessons.filter(isReady).find((lesson) => lesson.id === id) ?? null;
}

/**
 * The ready Lesson after (`1`) or before (`-1`) the one with `id`, passing over any still waiting;
 * `null` at either end.
 */
export function adjacentReadyLesson<L extends Listed>(
  lessons: readonly L[],
  id: L['id'],
  direction: 1 | -1,
): Ready<L> | null {
  const ordered = direction === 1 ? lessons : [...lessons].reverse();
  return firstReadyLesson(ordered.slice(ordered.findIndex((lesson) => lesson.id === id) + 1));
}

/** What Next leads to from the Lesson with `id`: a ready Lesson, only Lessons still waiting, or the end. */
export type Following<L extends Listed> = { to: 'lesson'; lesson: Ready<L> } | { to: 'waiting' } | { to: 'end' };

export function whatFollows<L extends Listed>(lessons: readonly L[], id: L['id']): Following<L> {
  const lesson = adjacentReadyLesson(lessons, id, 1);
  if (lesson !== null) return { to: 'lesson', lesson };
  const index = lessons.findIndex((each) => each.id === id);
  return index < lessons.length - 1 ? { to: 'waiting' } : { to: 'end' };
}
