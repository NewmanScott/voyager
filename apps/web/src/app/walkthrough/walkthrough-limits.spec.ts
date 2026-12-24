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
    delegationPath: null,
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

/** A Placed Hop in Paris, so the Route has a second marker to replay to after the Origin's. */
const PARIS_HOP: Hop = {
  index: 1, kind: 'responding', enriched: true, ip: '198.51.100.1', hostname: null,
  rtt: { minMs: 9.1, avgMs: 9.4, maxMs: 9.9, samples: 3 }, lossPercent: 0,
  network: { asn: null, organisation: null },
  location: { city: 'Paris', country: 'FR', point: { lat: 48.86, lng: 2.35 }, accuracyRadiusKm: 20 },
  placement: { placed: true, source: 'ipmap' },
};
const DRAWN_ROUTE: Hop[] = [PARIS_HOP, ...ROUTE.map((hop) => ({ ...hop, index: hop.index + 1 }))];

describe('the Limits Lesson', () => {
  it('comes last once the Trace is ready, about the Trace as a whole and about no one Hop', () => {
    const lessons = walkthrough(trace());
    const limits = lessons.at(-1);

    expect(limits).toMatchObject({ id: 'limits', title: 'Limits', status: 'ready', byline: 'About this Trace as a whole' });
    expect(limits?.status === 'ready' && lessonHop(limits)).toBeNull();
  });

  it('says the Trace is one vantage point, named by its Probe, and the return path may differ', () => {
    const text = textOf(limitsOf(trace()));

    expect(text).toContain(
      'This Trace was measured from one place: the Globalping Probe in Frankfurt, DE (AS24940). From another Origin the Route, its Hops and its round trips could all be different.',
    );
    expect(text).toContain('Traceroute sees only the way out.');
    expect(text).toContain('Each answer came back by a return path, which may not be the Route shown, and every round trip includes the time the way back took.');
    expect(text).not.toContain('anycast');
  });

  it('names the Voyager server as the one place when it traced the Route itself', () => {
    const text = textOf(limitsOf(trace({ origin: { ...ORIGIN, kind: 'server', label: 'Voyager API (us-east)' } })));

    expect(text).toContain('This Trace was measured from one place: the Voyager server, Voyager API (us-east).');
  });

  it('says what a Replay would be only for a Route with at least two markers, without claiming there is one', () => {
    const sentence =
      'Where the Route is replayed on the globe, the Replay is a reconstruction: it moves a marker along the drawn Route at one steady speed, so the round-trip times do not set its pace. No packet was captured or followed.';

    expect(textOf(limitsOf(trace({ hops: DRAWN_ROUTE })))).toContain(sentence);
    // Only the Origin has a marker: there is no Route to replay.
    expect(textOf(limitsOf(trace()))).not.toContain('Replay');
  });

  it('says Placed Hops have approximate locations from lookups, only when a Hop was placed', () => {
    const sentence =
      "The Placed Hops' locations come from lookups in RIPE IPmap, Hop hostnames and GeoLite2, so they are approximate.";

    expect(textOf(limitsOf(trace({ hops: DRAWN_ROUTE })))).toContain(sentence);
    expect(textOf(limitsOf(trace()))).not.toContain('approximate');
  });

  it('says an anycast Destination is announced from many locations, as IPmap found, without claiming which one answered', () => {
    const text = textOf(limitsOf(trace({ anycast: true })));

    expect(text).toContain(
      `RIPE IPmap's lookup found the Destination, ${DESTINATION_IP}, to be anycast: the same address is announced from many locations at once. It has no one location, so it is not placed on the globe.`,
    );
    expect(text).not.toContain('nearest');
  });

  it('says the same of an anycast Destination that did not answer (DESTINATION_NOT_REACHED)', () => {
    const notReached = { code: 'DESTINATION_NOT_REACHED' as const, message: 'The Destination did not answer.', at: '2026-12-14T10:00:00.000Z' };
    const text = textOf(limitsOf(trace({ anycast: true, hops: [PARIS_HOP], warnings: [notReached] })));

    expect(text).toContain(
      `RIPE IPmap's lookup found the Destination, ${DESTINATION_IP}, to be anycast: the same address is announced from many locations at once. It has no one location, so it is not placed on the globe.`,
    );
    expect(text).not.toContain('nearest');
  });

  it('says a Trace stopped early shows an incomplete Route (TRACE_TRUNCATED)', () => {
    const truncated = { code: 'TRACE_TRUNCATED' as const, message: 'The Trace stopped early.', at: '2026-12-14T10:00:00.000Z' };
    const lesson = limitsOf(trace({ hops: DRAWN_ROUTE, warnings: [truncated] }));

    expect(lesson?.status === 'ready' && lesson.whatHappened[0]).toBe('The Trace stopped after 2 Hops, before it finished; the Route shown is incomplete.');
  });

  it('ends with one line on what this Trace did show', () => {
    const lesson = limitsOf(trace({ hops: DRAWN_ROUTE }));

    expect(lesson?.status === 'ready' && lesson.whatHappened.at(-1)).toBe(
      'What it does show was measured: 2 Hops on the way out, and the round trips of those that answered.',
    );
  });

  it('keeps "how it works" to what the text above does not already say', () => {
    const lesson = limitsOf(trace());
    const how = lesson?.status === 'ready' ? lesson.howItWorks.join(' ') : '';

    expect(how).toContain('chosen by each network separately');
    expect(how).not.toContain('one Probe');
    expect(how).not.toContain('Traceroute learns about a Hop only from the answers');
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
      byline: 'Looked up by the Voyager server',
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
      byline: 'Looked up by the Voyager server',
    });
    expect(lesson?.status === 'ready' && lessonHop(lesson)).toBeNull();
    expect(textOf(lesson)).toContain(
      'DNS found only IPv6 addresses (AAAA records) for example.com, and no IPv4 address (an A record). Voyager traces IPv4 only, so no Route was traced.',
    );
    expect(lesson?.status === 'ready' && lesson.howItWorks.join(' ')).toContain('IPv6 addresses are 128 bits long');
  });

  it('keeps the Lessons for what arrived when no Hop came in time, then Limits (TRACE_TIMEOUT)', () => {
    expect(idsOf(failed('TRACE_TIMEOUT', { dns: DNS, destination: { ip: DESTINATION_IP, foundBy: 'dns' } }))).toEqual([
      'url:ready',
      'dns:ready',
      'limits:ready',
    ]);
    expect(idsOf(failed('TRACE_TIMEOUT'))).toEqual(['url:ready', 'limits:ready']);
  });

  it('opens Limits on a timed-out Trace by saying there is no Route, and says only what arrived (TRACE_TIMEOUT)', () => {
    const lesson = limitsOf(failed('TRACE_TIMEOUT', { dns: DNS, destination: { ip: DESTINATION_IP, foundBy: 'dns' }, origin: ORIGIN }));

    expect(lesson?.status === 'ready' && lesson.whatHappened).toEqual([
      'The Trace timed out before any Hop answered, so there is no Route to show.',
      'This Trace was measured from one place: the Globalping Probe in Frankfurt, DE (AS24940). From another Origin the Route, its Hops and its round trips could all be different.',
      'What it does show was measured before the time ran out: the DNS answer.',
    ]);
  });

  it('names no place when the Origin never arrived (TRACE_TIMEOUT)', () => {
    expect(textOf(limitsOf(failed('TRACE_TIMEOUT')))).not.toContain('one place');
  });

  it.each(['TRACE_SOURCE_UNAVAILABLE', 'BLOCKED_DESTINATION', 'INTERNAL', null] as const)(
    'has no Walkthrough when the failure is not about the Route (%s)',
    (failure) => {
      expect(walkthrough(failed(failure, { dns: DNS, destination: { ip: DESTINATION_IP, foundBy: 'dns' }, hops: ROUTE }))).toEqual([]);
    },
  );

  it.each(['DNS_NO_RESULT', 'DNS_FAILURE', 'NO_IPV4'] as const)('gives a Trace that failed over its name no Limits Lesson (%s)', (failure) => {
    expect(limitsOf(failed(failure))).toBeUndefined();
  });

  it('says nothing the lookup did not measure: no cause guessed for a name with no address (DNS_NO_RESULT)', () => {
    expect(textOf(walkthrough(failed('DNS_NO_RESULT'))[1])).not.toContain('typo');
  });

  it('says only that a name with no IPv4 address has IPv6 ones, not that the website works over IPv6 (NO_IPV4)', () => {
    const text = textOf(walkthrough(failed('NO_IPV4'))[1]);

    expect(text).toContain('So the name does exist, with IPv6 addresses; whether the website answers on them was not measured.');
    expect(text).not.toContain('browser');
  });
});
