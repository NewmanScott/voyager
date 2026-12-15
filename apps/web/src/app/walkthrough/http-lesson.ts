import type { HttpCheck, Target } from '@voyager/contracts';
import { httpCheckText } from '../panels/http-check-text';
import { isRunning } from '../trace/client-phase';
import type { ReadyLessonBase, WaitingLesson, WalkthroughTrace } from './lesson';
import { routeMeasurer } from './measurer';
import { tenthMs } from './wording';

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
  /** One round trip to the Destination, `at` its place on the bar; `null` where it could mislead. */
  roundTrip: { ms: number; at: number } | null;
}

export interface HttpLesson extends ReadyLessonBase {
  id: 'http';
  /** `null` for an HTTP Check that got no response. */
  waterfall: Waterfall | null;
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

export function httpLesson(trace: WalkthroughTrace): HttpLesson | WaitingLesson | null {
  const check = trace.httpCheck;
  if (check === null) {
    return isRunning(trace.phase)
      ? {
          id: 'http',
          title: 'HTTP',
          heading: HTTP_HEADING,
          status: 'waiting',
          reason: 'waiting for the HTTP Check',
        }
      : null;
  }
  const lesson = {
    id: 'http',
    title: 'HTTP',
    heading: HTTP_HEADING,
    status: 'ready',
    measuredBy: routeMeasurer(trace.origin).line,
  } as const;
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
  return hop?.kind === 'responding' ? tenthMs(hop.rtt.avgMs) : null;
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
    const segment = {
      label,
      ms,
      start: startMs / totalMs,
      width: ms / totalMs,
    };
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
