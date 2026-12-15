import type { FailureCode, Target } from '@voyager/contracts';
import type { ReadyLessonBase } from './lesson';
import { lookedUpBy } from './measurer';

/**
 * The Lessons of a Trace that failed before it had a Destination (#65): the DNS lookup found no
 * address, failed, or found only IPv6 ones. Each takes the DNS Lesson's place after the URL Lesson.
 * No `dns` event comes for a failed lookup, so the resolver can't be named.
 */

export interface DnsFailureLesson extends ReadyLessonBase {
  id: 'dns-failure';
}

export interface Ipv4Lesson extends ReadyLessonBase {
  id: 'ipv4';
}

const DNS_FAILURE_HOW_IT_WORKS = [
  'DNS, the Domain Name System, turns names into IP addresses. A resolver asks on your behalf, starting at the servers for the end of the name (such as .com) and being referred, one level at a time, to the servers responsible for the name itself.',
  'Those servers can answer that the name does not exist (NXDOMAIN), or that it exists but has no address records. A CNAME record can point the name at another name that has none. Or the question can go unanswered: a server is down, slow or refusing, and the resolver gives up after a while. Packets on the internet are addressed by IP address, so without one there is nothing to send them to.',
];

const DNS_NO_RESULT_TEXT = (hostname: string) => [
  `The Voyager server asked DNS for ${hostname}, and the answer held no address to trace: the name does not exist, has no A or AAAA record, or is an alias that leads nowhere.`,
  'Without an IP address there is nothing to send packets to, so no Route was traced. A typo in the name is the most common cause.',
];

const DNS_FAILURE_TEXT = (hostname: string) => [
  `The Voyager server asked DNS for ${hostname}, but the lookup failed: the resolver reported an error or did not answer in time.`,
  'This is often temporary, as when a DNS server is down or overloaded, so the same name may resolve if traced again. Without an IP address there was nothing to send packets to, so no Route was traced.',
];

const IPV4_HOW_IT_WORKS = [
  'IPv4 addresses are 32 bits long, written as four numbers such as 93.184.215.14, which allows about 4.3 billion of them: fewer than the devices now online. IPv6 addresses are 128 bits long, written in hexadecimal such as 2001:db8::1, which allows so many that they will not run out.',
  'The two are separate versions of IP: an IPv4 packet cannot be sent to an IPv6 address. DNS keeps them apart too, in A records for IPv4 and AAAA records for IPv6, and many names have both. Voyager traces IPv4 only.',
];

function dnsFailureLesson(target: Target, failure: 'DNS_NO_RESULT' | 'DNS_FAILURE'): DnsFailureLesson {
  const noResult = failure === 'DNS_NO_RESULT';
  return {
    id: 'dns-failure',
    title: 'DNS',
    heading: noResult ? 'Why the name has no address' : 'Why the DNS lookup failed',
    status: 'ready',
    measuredBy: lookedUpBy(null),
    whatHappened: noResult ? DNS_NO_RESULT_TEXT(target.hostname) : DNS_FAILURE_TEXT(target.hostname),
    howItWorks: DNS_FAILURE_HOW_IT_WORKS,
  };
}

function ipv4Lesson(target: Target): Ipv4Lesson {
  return {
    id: 'ipv4',
    title: 'IPv4 and IPv6',
    heading: 'Why there was no address to trace',
    status: 'ready',
    measuredBy: lookedUpBy(null),
    whatHappened: [
      `DNS found only IPv6 addresses (AAAA records) for ${target.hostname}, and no IPv4 address (an A record). Voyager traces IPv4 only, so no Route was traced.`,
      'The website may well open in a browser on a network with IPv6: the name is fine, only not reachable over IPv4.',
    ],
    howItWorks: IPV4_HOW_IT_WORKS,
  };
}

type FailureLesson = DnsFailureLesson | Ipv4Lesson;

/**
 * What each failure code gives the Walkthrough: whether the failed Trace has one at all (only when
 * the failure is about the Target or the Route), and the Lesson on why it failed, where there is one.
 */
const FAILURES: Record<FailureCode, { hasWalkthrough: boolean; lesson?: (target: Target) => FailureLesson }> = {
  DNS_NO_RESULT: { hasWalkthrough: true, lesson: (target) => dnsFailureLesson(target, 'DNS_NO_RESULT') },
  DNS_FAILURE: { hasWalkthrough: true, lesson: (target) => dnsFailureLesson(target, 'DNS_FAILURE') },
  NO_IPV4: { hasWalkthrough: true, lesson: ipv4Lesson },
  TRACE_TIMEOUT: { hasWalkthrough: true },
  TRACE_SOURCE_UNAVAILABLE: { hasWalkthrough: false },
  BLOCKED_DESTINATION: { hasWalkthrough: false },
  INTERNAL: { hasWalkthrough: false },
};

/** Whether a Trace that failed with `failure` (`null`: with no code) still has a Walkthrough. */
export function failedTraceHasWalkthrough(failure: FailureCode | null): boolean {
  return failure !== null && FAILURES[failure].hasWalkthrough;
}

/** The Lesson explaining why a Trace failed, where it has one; `null` otherwise. */
export function failureLesson(target: Target, failure: FailureCode | null): FailureLesson | null {
  return failure === null ? null : (FAILURES[failure].lesson?.(target) ?? null);
}
