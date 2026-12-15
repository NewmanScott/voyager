import type { HttpCheck, Target } from '@voyager/contracts';
import { TIMING_LABELS, httpCheckText } from '../panels/http-check-text';
import { isRunning } from '../trace/client-phase';
import type { ReadyLessonBase, WaitingLesson, WalkthroughTrace } from './lesson';
import { routeMeasurer } from './measurer';
import { capitalised, tenthMs } from './wording';

/** The HTTP Lesson (#64): what the HTTP Check measured, its time to scale. */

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
  /** The Destination's average round trip, `at` its place on the bar; `null` where it could mislead. */
  roundTrip: { ms: number; at: number } | null;
}

export interface HttpLesson extends ReadyLessonBase {
  id: 'http';
  /** `null` for an HTTP Check that got no response. */
  waterfall: Waterfall | null;
}

const HTTP_HEADING = 'What the HTTP Check measured';

/** The parts of the HTTP Check's time the bar draws, in the order the request goes through them. */
const SEGMENTS: (keyof HttpCheck['timings'])[] = ['tcpMs', 'tlsMs', 'firstByteMs', 'downloadMs'];

function howItWorks(measurer: string, hostOverride: boolean): string[] {
  const Measurer = capitalised(measurer);
  return [
    `Opening a page takes several exchanges before any of it arrives. TCP opens the connection: ${measurer} sends a SYN, the Destination answers with a SYN-ACK, and after that one round trip the connection is open. For https a TLS handshake follows, agreeing the keys that encrypt everything after it; it costs one or two more round trips, plus the time to do the cryptography. Then the HTTP request goes out, and waiting for the first byte is one more round trip plus the time the website takes to answer. Download is the rest of the response arriving.`,
    `Status codes come in classes: the 200s mean success, the 300s a redirect to another address, the 400s a problem with what was asked for, and the 500s a failure at the website. Voyager makes one HTTP request and shows a redirect without following it. ${
      hostOverride
        ? `${Measurer} could not be handed the Destination IP, so it was given the hostname and looked it up itself: it may have reached a different address.`
        : `${Measurer} was given the Destination IP, so the HTTP Check did no DNS lookup of its own.`
    }`,
  ];
}

const NO_RESPONSE_HOW_IT_WORKS = [
  'An HTTP Check fails before any response when the connection cannot be opened, because nothing answers on the port or a firewall drops the packets, or when the TLS handshake fails, for example over a certificate. It times out when the response does not arrive in time. Either way, the Route can still reach the Destination: traceroute and HTTP are separate measurements.',
];

function noResponseMeaning(outcome: Exclude<HttpCheck['outcome'], 'ok'>, measurer: string): string {
  return outcome === 'timeout'
    ? `${capitalised(measurer)} sent the HTTP request, but no complete response came back in time, so there is no breakdown of the time to show.`
    : `${capitalised(measurer)} could not open the connection, or could not finish the TLS handshake, so no HTTP request was answered and there is no breakdown of the time to show.`;
}

export function httpLesson(trace: WalkthroughTrace): HttpLesson | WaitingLesson | null {
  const check = trace.httpCheck;
  if (check === null) {
    return isRunning(trace.phase)
      ? { id: 'http', title: 'HTTP', heading: HTTP_HEADING, status: 'waiting', reason: 'waiting for the HTTP Check' }
      : null;
  }
  const measurer = routeMeasurer(trace.origin);
  const lesson = { id: 'http', title: 'HTTP', heading: HTTP_HEADING, status: 'ready', measuredBy: measurer.line } as const;
  if (check.outcome !== 'ok') {
    return {
      ...lesson,
      whatHappened: [`${httpCheckText(check).outcome}.`, noResponseMeaning(check.outcome, measurer.name)],
      howItWorks: NO_RESPONSE_HOW_IT_WORKS,
      waterfall: null,
    };
  }
  const hostOverride = trace.warnings.some((warning) => warning.code === 'HOST_OVERRIDE_UNSUPPORTED');
  const bar = waterfall(check, hostOverride ? null : destinationRoundTrip(trace));
  // The text compares with the round trip only where the bar marks it (#59).
  const roundTripMs = bar?.roundTrip?.ms ?? null;
  const { tcpMs, tlsMs } = check.timings;
  return {
    ...lesson,
    // The waterfall's list gives each part in ms: the text compares and explains, never only repeats them.
    whatHappened: [
      statusText(check),
      protocolText(check.protocol, measurer.name),
      tcpMs === null || roundTripMs === null ? null : tcpText(tcpMs, roundTripMs),
      tlsText(tlsMs, roundTripMs, trace.target?.scheme ?? null),
      firstByteText(check),
      bar === null ? null : totalText(check, bar.totalMs, measurer.name),
    ].filter((paragraph) => paragraph !== null),
    howItWorks: howItWorks(measurer.name, hostOverride),
    waterfall: bar,
  };
}

/** One round trip to the Destination: its Hop's average RTT, to a tenth of a ms; `null` when it never answered. */
function destinationRoundTrip({ hops, destination }: WalkthroughTrace): number | null {
  const hop = hops.find((each) => each.kind === 'responding' && each.ip === destination?.ip);
  return hop?.kind === 'responding' ? tenthMs(hop.rtt.avgMs) : null;
}

/**
 * The bar, from the parts measured. The round trip is marked where it can be trusted: not when the
 * Destination never answered, the Probe may have reached another IP (#59), or it is longer than the bar.
 */
function waterfall(check: HttpCheck, roundTripMs: number | null): Waterfall | null {
  const measured = SEGMENTS.flatMap((key) => {
    const ms = check.timings[key];
    return ms === null ? [] : [{ label: TIMING_LABELS[key], ms }];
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
function roundTripCount(ms: number, roundTripMs: number): number {
  return Math.max(1, Math.round(ms / roundTripMs));
}

function tcpText(tcpMs: number, roundTripMs: number): string {
  const measured = `the ${roundTripMs} ms average round trip the traceroute measured to the Destination`;
  const count = roundTripCount(tcpMs, roundTripMs);
  return count === 1
    ? `The TCP handshake took ${tcpMs} ms, about one round trip, matching ${measured}.`
    : `The TCP handshake took ${tcpMs} ms, about ${count} times ${measured}.`;
}

/** The TLS handshake as round trips, never a TLS version: Voyager does not keep it (#59). */
function tlsText(tlsMs: number | null, roundTripMs: number | null, scheme: Target['scheme'] | null): string | null {
  if (tlsMs === null) return scheme === 'http' ? 'There was no TLS handshake: http is not encrypted.' : null;
  if (roundTripMs === null) return null;
  const count = roundTripCount(tlsMs, roundTripMs);
  return `The TLS handshake took ${tlsMs} ms, ${count === 1 ? 'about one round trip' : `about ${count} round trips`}.`;
}

/** What waiting for the first byte measured, and whether it was the longest part. */
function firstByteText({ timings }: HttpCheck): string | null {
  const { firstByteMs } = timings;
  if (firstByteMs === null) return null;
  const others = SEGMENTS.filter((key) => key !== 'firstByteMs').map((key) => timings[key] ?? 0);
  return others.every((ms) => firstByteMs > ms)
    ? 'The longest part was waiting for the first byte: from sending the HTTP request until the response began to arrive.'
    : 'Waiting for the first byte ran from sending the HTTP request until the response began to arrive.';
}

/** Said only when the parts drawn don't add up to the total reported, with or without its DNS time. */
function totalText({ timings }: HttpCheck, partsMs: number, measurer: string): string | null {
  const { totalMs, dnsMs } = timings;
  if (totalMs === null) return null;
  const close = (a: number, b: number) => Math.abs(a - b) <= 1;
  if (close(partsMs, totalMs) || (dnsMs !== null && close(partsMs + dnsMs, totalMs))) return null;
  return `The parts add up to ${partsMs} ms; ${measurer} reported ${totalMs} ms in all.`;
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

function protocolText(protocol: string | null, measurer: string): string {
  if (protocol === null) return `${capitalised(measurer)} did not report which version of HTTP it used.`;
  return PROTOCOL_NOTES[protocol] ?? `It came over ${protocol}.`;
}
