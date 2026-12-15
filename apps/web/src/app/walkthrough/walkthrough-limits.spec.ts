import type { Hop, Origin } from '@voyager/contracts';
import type { WalkthroughTrace } from './lesson';
import { type Lesson, lessonHop, walkthrough } from './walkthrough';

const ORIGIN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Frankfurt, DE (AS24940)',
  network: { asn: 24940, organisation: 'Hetzner Online GmbH' },
  location: { city: 'Frankfurt', country: 'DE', point: { lat: 50.11, lng: 8.68 }, accuracyRadiusKm: 20 },
};

const DESTINATION_IP = '104.16.132.229';

const ROUTE: Hop[] = [
  {
    index: 1, kind: 'responding', enriched: true, ip: DESTINATION_IP, hostname: null,
    rtt: { minMs: 3.1, avgMs: 3.4, maxMs: 3.9, samples: 3 }, lossPercent: 0,
    network: { asn: 13335, organisation: 'Cloudflare, Inc.' },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'anycast' },
  },
];

/** A finished Trace from Frankfurt whose Destination answered at Hop 1. */
function trace(overrides: Partial<WalkthroughTrace> = {}): WalkthroughTrace {
  return {
    phase: 'ready',
    target: { url: 'https://example.com/', hostname: 'example.com', scheme: 'https' },
    dns: null,
    destination: { ip: DESTINATION_IP, foundBy: 'dns' },
    origin: ORIGIN,
    hops: ROUTE,
    summary: null,
    httpCheck: null,
    warnings: [],
    failure: null,
    anycast: false,
    ...overrides,
  };
}

const limitsOf = (t: WalkthroughTrace) => walkthrough(t).find((lesson) => lesson.id === 'limits');
const textOf = (lesson: Lesson | undefined) => (lesson?.status === 'ready' ? lesson.whatHappened.join(' ') : '');

describe('the Limits Lesson', () => {
  it('comes last once the Trace is ready, measured by nobody and about no one Hop', () => {
    const lessons = walkthrough(trace());
    const limits = lessons.at(-1);

    expect(limits).toMatchObject({ id: 'limits', title: 'Limits', status: 'ready', measuredBy: null });
    expect(limits?.status === 'ready' && lessonHop(limits)).toBeNull();
  });

  it('says the Trace is one vantage point, the return path may differ, and the Replay is a reconstruction', () => {
    const text = textOf(limitsOf(trace()));

    expect(text).toContain(
      'This Trace was measured from one place: the Probe, Globalping probe, Frankfurt, DE (AS24940). From another Origin the Route, its Hops and its round trips could all be different.',
    );
    expect(text).toContain('Traceroute sees only the way out.');
    expect(text).toContain('Each answer came back by a return path, which may not be the Route shown, and every round trip includes the time the way back took.');
    expect(text).toContain('The Replay is a reconstruction');
    expect(text).not.toContain('anycast');
  });

  it('names the Voyager server as the one place when it traced the Route itself', () => {
    const text = textOf(limitsOf(trace({ origin: { ...ORIGIN, kind: 'server', label: 'Voyager API (us-east)' } })));

    expect(text).toContain('This Trace was measured from one place: the Voyager server, Voyager API (us-east).');
  });

  it('says an anycast Destination is served from many locations, which is why it is not placed', () => {
    const text = textOf(limitsOf(trace({ anycast: true })));

    expect(text).toContain(
      `The Destination, ${DESTINATION_IP}, is anycast: the same address is announced from many locations at once, and the Probe reached the nearest. It has no one location, so it is not placed on the globe.`,
    );
  });

  it.each(['submitting', 'resolving', 'tracing', 'enriching'] as const)('waits for the Trace to finish while %s', (phase) => {
    expect(limitsOf(trace({ phase }))).toMatchObject({ status: 'waiting', reason: 'waiting for the Trace to finish' });
  });
});

const DNS: NonNullable<WalkthroughTrace['dns']> = {
  resolver: 'Voyager API (us-east)',
  records: [{ type: 'A', value: DESTINATION_IP, ttl: 300 }],
  destinationIp: DESTINATION_IP,
  durationMs: 14,
};

/** A Trace that failed with `failure`, before DNS had answered. */
const failed = (failure: WalkthroughTrace['failure'], overrides: Partial<WalkthroughTrace> = {}) =>
  trace({ phase: 'failed', failure, destination: null, origin: null, hops: [], ...overrides });
const idsOf = (t: WalkthroughTrace) => walkthrough(t).map(({ id, status }) => `${id}:${status}`);

describe('the Walkthrough of a failed Trace', () => {
  it('explains a name with no address records after the URL Lesson (DNS_NO_RESULT)', () => {
    const lessons = walkthrough(failed('DNS_NO_RESULT'));

    expect(lessons.map(({ id }) => id)).toEqual(['url', 'dns-failure']);
    const lesson = lessons[1];
    expect(lesson).toMatchObject({
      title: 'DNS',
      heading: 'Why the name has no address',
      status: 'ready',
      measuredBy: 'Looked up by the Voyager server',
    });
    expect(lesson?.status === 'ready' && lessonHop(lesson)).toBeNull();
    expect(textOf(lesson)).toContain(
      'The Voyager server asked DNS for example.com, and the answer held no address to trace: the name does not exist, has no A or AAAA record, or is an alias that leads nowhere.',
    );
    expect(textOf(lesson)).toContain('Without an IP address there is nothing to send packets to, so no Route was traced.');
  });

  it('explains a lookup that failed, often for a while only (DNS_FAILURE)', () => {
    const lessons = walkthrough(failed('DNS_FAILURE'));

    expect(lessons.map(({ id }) => id)).toEqual(['url', 'dns-failure']);
    expect(lessons[1]).toMatchObject({ title: 'DNS', heading: 'Why the DNS lookup failed' });
    expect(textOf(lessons[1])).toContain(
      'The Voyager server asked DNS for example.com, but the lookup failed: the resolver reported an error or did not answer in time.',
    );
    expect(textOf(lessons[1])).toContain('This is often temporary');
  });

  it('explains IPv4 and IPv6 for a name with only IPv6 addresses (NO_IPV4)', () => {
    const lessons = walkthrough(failed('NO_IPV4'));

    expect(lessons.map(({ id }) => id)).toEqual(['url', 'ipv4']);
    const lesson = lessons[1];
    expect(lesson).toMatchObject({
      title: 'IPv4 and IPv6',
      heading: 'Why there was no address to trace',
      measuredBy: 'Looked up by the Voyager server',
    });
    expect(lesson?.status === 'ready' && lessonHop(lesson)).toBeNull();
    expect(textOf(lesson)).toContain(
      'DNS found only IPv6 addresses (AAAA records) for example.com, and no IPv4 address (an A record). Voyager traces IPv4 only, so no Route was traced.',
    );
    expect(lesson?.status === 'ready' && lesson.howItWorks.join(' ')).toContain('IPv6 addresses are 128 bits long');
  });

  it('keeps the Lessons for what arrived when no Hop came in time (TRACE_TIMEOUT)', () => {
    expect(idsOf(failed('TRACE_TIMEOUT', { dns: DNS, destination: { ip: DESTINATION_IP, foundBy: 'dns' } }))).toEqual([
      'url:ready',
      'dns:ready',
    ]);
    expect(idsOf(failed('TRACE_TIMEOUT'))).toEqual(['url:ready']);
  });

  it.each(['TRACE_SOURCE_UNAVAILABLE', 'BLOCKED_DESTINATION', 'INTERNAL', null] as const)(
    'has no Walkthrough when the failure is not about the Route (%s)',
    (failure) => {
      expect(walkthrough(failed(failure, { dns: DNS, destination: { ip: DESTINATION_IP, foundBy: 'dns' }, hops: ROUTE }))).toEqual([]);
    },
  );

  it('gives a failed Trace no Limits Lesson', () => {
    expect(limitsOf(failed('TRACE_TIMEOUT'))).toBeUndefined();
  });
});
