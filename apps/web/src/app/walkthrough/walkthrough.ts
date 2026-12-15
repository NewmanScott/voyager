import type { Hop, HttpCheck, Origin, Target, Trace, Warning } from '@voyager/contracts';
import { type ClientPhase, isRunning } from '../trace/client-phase';
import { httpCheckText } from '../panels/http-check-text';
import type { DestinationView } from '../trace/trace-store';

/**
 * What the Walkthrough reads: a Trace snapshot, live or finished. The Phase is the client's, the
 * Target is `null` until the API has accepted it, and the Destination is TraceStore's: the DNS pick
 * or the IP-literal Target, `null` until known.
 */
export type WalkthroughTrace = Pick<Trace, 'dns' | 'origin' | 'summary' | 'httpCheck'> & {
  phase: ClientPhase;
  target: Target | null;
  destination: DestinationView | null;
  hops: readonly Hop[];
  warnings: readonly Warning[];
};

export type LessonId = 'url' | 'path' | 'http';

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

/** One part of the HTTP Check's time, placed on a bar that runs from 0 to 1. */
export interface WaterfallSegment {
  label: string;
  ms: number;
  start: number;
  width: number;
}

/** The HTTP Check's time, to scale: its segments and, where it can be trusted, one round trip. */
export interface Waterfall {
  segments: WaterfallSegment[];
  /** The sum of the segments: the whole bar. */
  totalMs: number;
  /** One round trip to the Destination, `at` its place on the bar; `null` where it could mislead. */
  roundTrip: { ms: number; at: number } | null;
}

export interface HttpLesson extends ReadyLessonBase {
  id: 'http';
  /** `null` for an HTTP Check that got no response. */
  waterfall: Waterfall | null;
}

/** A Lesson with its data, keyed on its id: each kind carries its own fields. */
export type ReadyLesson = UrlLesson | PathLesson | HttpLesson;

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

const HTTP_HEADING = 'What the HTTP Check measured';

/** The parts of the HTTP Check's time the bar draws, in the order the request goes through them. */
const SEGMENTS: [keyof HttpCheck['timings'], string][] = [
  ['tcpMs', 'TCP'],
  ['tlsMs', 'TLS'],
  ['firstByteMs', 'Waiting for first byte'],
  ['downloadMs', 'Download'],
];

const HTTP_HOW_IT_WORKS = [
  'Opening a page takes several exchanges before any of it arrives. TCP opens the connection: the Probe sends a SYN, the Destination answers with a SYN-ACK, and after that one round trip the connection is open. For https a TLS handshake follows, agreeing the keys that encrypt everything after it; it costs one or two more round trips, plus the time to do the cryptography. Then the HTTP request goes out, and waiting for the first byte is one more round trip plus the time the website takes to answer. Download is the rest of the response arriving.',
  'Status codes come in classes: the 200s mean success, the 300s a redirect to another address, the 400s a problem with what was asked for, and the 500s a failure at the website. Voyager makes one HTTP request and shows a redirect without following it. The Probe was given the Destination IP, so the HTTP Check did no DNS lookup of its own.',
];

const NO_RESPONSE_HOW_IT_WORKS = [
  'An HTTP Check fails before any response when the connection cannot be opened, because nothing answers on the port or a firewall drops the packets, or when the TLS handshake fails, for example over a certificate. It times out when the response does not arrive in time. Either way, the Route can still reach the Destination: traceroute and HTTP are separate measurements.',
];

const NO_RESPONSE_MEANING: Record<Exclude<HttpCheck['outcome'], 'ok'>, string> = {
  timeout:
    'The Probe sent the HTTP request, but no complete response came back in time, so there is no breakdown of the time to show.',
  failed:
    'The Probe could not open the connection, or could not finish the TLS handshake, so no HTTP request was answered and there is no breakdown of the time to show.',
};

function httpLesson(trace: WalkthroughTrace): Lesson | null {
  const check = trace.httpCheck;
  if (check === null) {
    return isRunning(trace.phase)
      ? { id: 'http', title: 'HTTP', heading: HTTP_HEADING, status: 'waiting', reason: 'waiting for the HTTP Check' }
      : null;
  }
  const lesson = { id: 'http', title: 'HTTP', heading: HTTP_HEADING, status: 'ready', measuredBy: measuredByOrigin(trace.origin) } as const;
  if (check.outcome !== 'ok') {
    return {
      ...lesson,
      whatHappened: [`${httpCheckText(check).outcome}.`, NO_RESPONSE_MEANING[check.outcome]],
      howItWorks: NO_RESPONSE_HOW_IT_WORKS,
      waterfall: null,
    };
  }
  const roundTripMs = roundTrip(trace);
  const { tcpMs, tlsMs } = check.timings;
  return {
    ...lesson,
    whatHappened: [
      statusText(check),
      protocolText(check.protocol),
      tcpMs === null ? null : tcpText(tcpMs, roundTripMs),
      tlsText(tlsMs, roundTripMs, trace.target?.scheme ?? null),
    ].filter((paragraph) => paragraph !== null),
    howItWorks: HTTP_HOW_IT_WORKS,
    waterfall: waterfall(check, roundTripMs),
  };
}

/**
 * One round trip to the Destination: its Hop's average RTT, to a tenth of a ms. `null` when it would
 * mislead: the Destination never answered, or the Probe may have reached another IP (#59).
 */
function roundTrip({ hops, destination, warnings }: WalkthroughTrace): number | null {
  if (warnings.some((warning) => warning.code === 'HOST_OVERRIDE_UNSUPPORTED')) return null;
  const hop = hops.find((each) => each.kind === 'responding' && each.ip === destination?.ip);
  return hop?.kind === 'responding' ? Math.round(hop.rtt.avgMs * 10) / 10 : null;
}

function waterfall(check: HttpCheck, roundTripMs: number | null): Waterfall | null {
  const measured = SEGMENTS.flatMap(([key, label]) => {
    const ms = check.timings[key];
    return ms === null ? [] : [{ label, ms }];
  });
  const totalMs = measured.reduce((sum, { ms }) => sum + ms, 0);
  if (totalMs === 0) return null;
  let startMs = 0;
  const segments = measured.map(({ label, ms }) => {
    const segment = { label, ms, start: startMs / totalMs, width: ms / totalMs };
    startMs += ms;
    return segment;
  });
  return {
    segments,
    totalMs,
    roundTrip: roundTripMs === null || roundTripMs > totalMs ? null : { ms: roundTripMs, at: roundTripMs / totalMs },
  };
}

/** How many round trips `ms` is, rounded, and at least one. */
function roundTrips(ms: number, roundTripMs: number): string {
  const count = Math.max(1, Math.round(ms / roundTripMs));
  return count === 1 ? 'about one round trip' : `about ${count} round trips`;
}

function tcpText(tcpMs: number, roundTripMs: number | null): string {
  if (roundTripMs === null) return `The TCP handshake took ${tcpMs} ms.`;
  const trips = roundTrips(tcpMs, roundTripMs);
  const measured = `the ${roundTripMs} ms the traceroute measured to the Destination`;
  return trips === 'about one round trip'
    ? `The TCP handshake took ${tcpMs} ms, ${trips}, matching ${measured}.`
    : `The TCP handshake took ${tcpMs} ms, ${trips} of ${measured}.`;
}

/** The TLS handshake as round trips, never a TLS version: Voyager does not keep it (#59). */
function tlsText(tlsMs: number | null, roundTripMs: number | null, scheme: Target['scheme'] | null): string | null {
  if (tlsMs === null) return scheme === 'http' ? 'There was no TLS handshake: http is not encrypted.' : null;
  return roundTripMs === null
    ? `The TLS handshake took ${tlsMs} ms.`
    : `The TLS handshake took ${tlsMs} ms, ${roundTrips(tlsMs, roundTripMs)}.`;
}

function statusText({ statusCode: code, redirectLocation }: HttpCheck): string | null {
  if (code === null) return null;
  const status = `The response was status ${code}`;
  if (code >= 200 && code < 300) return `${status}: success, the page was sent back.`;
  if (code >= 300 && code < 400) {
    return redirectLocation === null
      ? `${status}: a redirect, with no new address given.`
      : `${status}: a redirect to ${redirectLocation}. Voyager shows it but does not follow it, so these timings are for this first response only.`;
  }
  if (code >= 400 && code < 500) return `${status}: the website answered, but refused what was asked for or could not find it.`;
  if (code >= 500 && code < 600) return `${status}: the website answered with an error of its own.`;
  return `${status}.`;
}

const PROTOCOL_NOTES: Record<string, string> = {
  'HTTP/2': 'It came over HTTP/2, which carries many requests at once over one connection.',
  'HTTP/1.1': 'It came over HTTP/1.1, which carries one request at a time on a connection.',
};

function protocolText(protocol: string | null): string {
  if (protocol === null) return 'The Probe did not report which version of HTTP it used.';
  return PROTOCOL_NOTES[protocol] ?? `It came over ${protocol}.`;
}

/** The Lessons of a Trace's Walkthrough, in cycle order; empty when it has none (#59). */
export function walkthrough(trace: WalkthroughTrace): Lesson[] {
  if (trace.target === null) return [];
  return [urlLesson(trace.target, trace.destination), pathLesson(trace), httpLesson(trace)].filter((lesson) => lesson !== null);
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
