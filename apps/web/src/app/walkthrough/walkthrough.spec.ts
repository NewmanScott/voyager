import { type DelegationPath, type Hop, type HttpCheck, type Target, TraceRecording } from '@voyager/contracts';
import mostlySilent from '../../../../../packages/contracts/fixtures/recordings/mostly-silent.json';
import notReached from '../../../../../packages/contracts/fixtures/recordings/not-reached.json';
import originDoubtful from '../../../../../packages/contracts/fixtures/recordings/origin-doubtful.json';
import reachable from '../../../../../packages/contracts/fixtures/recordings/reachable.json';
import type { HttpLesson } from './http-lesson';
import type { WalkthroughTrace } from './lesson';
import {
  adjacentReadyLesson,
  firstReadyLesson,
  lessonHop,
  readyLesson,
  walkthrough,
  whatFollows,
} from './walkthrough';

const EXAMPLE: Target = { url: 'https://example.com/docs/start?lang=en', hostname: 'example.com', scheme: 'https' };

/** A Trace just accepted by the API: the Target is known, nothing else yet. */
function trace(overrides: Partial<WalkthroughTrace> = {}): WalkthroughTrace {
  return {
    phase: 'resolving',
    target: EXAMPLE,
    dns: null,
    delegationPath: null,
    destination: null,
    origin: null,
    hops: [],
    summary: null,
    httpCheck: null,
    warnings: [],
    failure: null,
    anycast: false,
    ...overrides,
  };
}

describe('the URL Lesson', () => {
  it('splits a hostname Target into scheme, hostname and path, and says which part DNS looks up', () => {
    const [url] = walkthrough(trace());

    expect(url).toMatchObject({
      id: 'url',
      title: 'URL',
      status: 'ready',
      byline: null,
      parts: [
        { label: 'Scheme', value: 'https' },
        { label: 'Hostname', value: 'example.com' },
        { label: 'Path', value: '/docs/start?lang=en' },
      ],
    });
    expect(url?.status === 'ready' && url.whatHappened.join(' ')).toContain(
      'DNS looks up example.com to find the IP address to send packets to.',
    );
  });

  it('says no DNS lookup was needed for an IP-literal Target', () => {
    const [url] = walkthrough(
      trace({
        target: { url: 'http://1.1.1.1/', hostname: '1.1.1.1', scheme: 'http' },
        destination: { ip: '1.1.1.1', foundBy: 'ipLiteral' },
      }),
    );

    expect(url).toMatchObject({
      status: 'ready',
      parts: [
        { label: 'Scheme', value: 'http' },
        { label: 'IP address', value: '1.1.1.1' },
        { label: 'Path', value: '/' },
      ],
    });
    const text = url?.status === 'ready' ? url.whatHappened.join(' ') : '';
    expect(text).toContain('1.1.1.1 is already an IP address, so no DNS lookup was needed: the Probe traced it directly.');
    expect(text).not.toContain('DNS looks up');
  });
});

describe('which Lessons a Trace has', () => {
  it('has no Walkthrough before the API has accepted a Target', () => {
    expect(walkthrough(trace({ phase: 'idle', target: null }))).toEqual([]);
  });

  it.each(['submitting', 'resolving', 'tracing'] as const)(
    'lists the Path Lesson as waiting for the Route while %s with no Hops yet',
    (phase) => {
      const lessons = walkthrough(trace({ phase }));

      expect(lessons.map(({ id, status }) => ({ id, status }))).toEqual([
        { id: 'url', status: 'ready' },
        { id: 'dns', status: 'waiting' },
        { id: 'path', status: 'waiting' },
        { id: 'round-trips', status: 'waiting' },
        { id: 'silent-hops', status: 'waiting' },
        { id: 'networks', status: 'waiting' },
        { id: 'http', status: 'waiting' },
        { id: 'limits', status: 'waiting' },
      ]);
      expect(lessons[2]).toMatchObject({ title: 'Path', reason: 'waiting for the Route' });
    },
  );
});

const ORIGIN: NonNullable<WalkthroughTrace['origin']> = {
  kind: 'probe',
  label: 'Globalping probe, Frankfurt, DE (AS24940)',
  network: { asn: 24940, organisation: 'Hetzner Online GmbH' },
  location: { city: 'Frankfurt', country: 'DE', point: { lat: 50.11, lng: 8.68 }, accuracyRadiusKm: 20 },
};
const DNS: NonNullable<WalkthroughTrace['dns']> = {
  resolver: 'Voyager API (us-east)',
  records: [{ type: 'A', value: '93.184.215.14', ttl: 300 }],
  destinationIp: '93.184.215.14',
  durationMs: 14,
};
/** DNS has picked the Destination. */
const RESOLVED = { dns: DNS, destination: { ip: DNS.destinationIp, foundBy: 'dns' as const } };
const rtt = (avgMs: number) => ({ minMs: avgMs - 0.2, avgMs, maxMs: avgMs + 0.3, samples: 3 });
function responding(index: number, ip: string, avgMs: number): Hop {
  return {
    index, kind: 'responding', enriched: false, ip, hostname: null, rtt: rtt(avgMs), lossPercent: 0,
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'pending' },
  };
}
const ROUTE: Hop[] = [
  { index: 1, kind: 'internal', enriched: false, rtt: rtt(0.5) },
  responding(2, '52.93.28.155', 2.1),
  { index: 3, kind: 'silent', enriched: false, lossPercent: 100 },
  responding(4, '93.184.215.14', 3.6),
];

const pathOf = (snapshot: WalkthroughTrace) => walkthrough(snapshot).find((lesson) => lesson.id === 'path');
const textOf = (lesson: ReturnType<typeof pathOf>) => (lesson?.status === 'ready' ? lesson.whatHappened.join(' ') : '');

describe('the Path Lesson', () => {
  it('counts the Hops found so far while tracing, measured by the Probe, named by the Origin label', () => {
    const path = pathOf(trace({ phase: 'tracing', ...RESOLVED, origin: ORIGIN, hops: ROUTE.slice(0, 2) }));

    expect(path).toMatchObject({
      status: 'ready',
      byline: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
      focusHop: null,
    });
    expect(textOf(path)).toContain('So far the Probe has found 2 Hops on the way to 93.184.215.14.');
  });

  it('fills in as more Hops arrive, and focuses the Destination Hop once it answers', () => {
    const path = pathOf(trace({ phase: 'tracing', ...RESOLVED, origin: ORIGIN, hops: ROUTE }));

    expect(path).toMatchObject({ focusHop: 4 });
    expect(textOf(path)).toContain('So far the Probe has found 4 Hops on the way to 93.184.215.14.');
    expect(textOf(path)).toContain('The Destination answered at Hop 4.');
  });

  it('gives the whole Route once tracing is over', () => {
    const path = pathOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN, hops: ROUTE }));

    expect(textOf(path)).toContain('The Probe found 4 Hops on the way to 93.184.215.14.');
    expect(textOf(path)).toContain('The Destination answered at Hop 4.');
  });

  it('says one Hop, not one Hops', () => {
    const path = pathOf(trace({ phase: 'tracing', ...RESOLVED, hops: ROUTE.slice(0, 1) }));

    expect(textOf(path)).toContain('So far the Probe has found 1 Hop on the way to 93.184.215.14.');
  });

  it('gives its focus Hop as the Hop the Lesson opens, where the URL Lesson opens none', () => {
    const snapshot = trace({ phase: 'ready', ...RESOLVED, hops: ROUTE });
    const [url] = walkthrough(snapshot);
    const path = pathOf(snapshot);

    expect(url?.status === 'ready' && lessonHop(url)).toBeNull();
    expect(path?.status === 'ready' && lessonHop(path)).toBe(4);
  });

  it('focuses nothing and says so when the Destination never answered', () => {
    const path = pathOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN, hops: ROUTE.slice(0, 3) }));

    expect(path).toMatchObject({ focusHop: null });
    expect(textOf(path)).toContain('The Destination did not answer, so the Route ends at Hop 3, short of it.');
  });

  it('uses the IP-literal Target as the Destination, with no DNS', () => {
    const path = pathOf(
      trace({
        phase: 'tracing',
        target: { url: 'http://93.184.215.14/', hostname: '93.184.215.14', scheme: 'http' },
        destination: { ip: '93.184.215.14', foundBy: 'ipLiteral' },
        hops: ROUTE,
      }),
    );

    expect(path).toMatchObject({ focusHop: 4 });
  });

  it('names the Voyager server when it traced the Route itself', () => {
    const server = { ...ORIGIN, kind: 'server' as const, label: 'Voyager API (local)' };

    const path = pathOf(trace({ phase: 'tracing', origin: server, hops: ROUTE }));

    expect(path).toMatchObject({ byline: 'Measured by the Voyager server: Voyager API (local)' });
    expect(path?.status === 'ready' && path.whatHappened.join(' ')).toContain('So far the Voyager server has found 4 Hops');
  });

  it('claims no measurer until the Origin is known', () => {
    expect(pathOf(trace({ phase: 'tracing', hops: ROUTE }))).toMatchObject({ status: 'ready', byline: null });
  });

  it('explains how raising the TTL reveals each Hop', () => {
    const path = pathOf(trace({ phase: 'tracing', hops: ROUTE }));

    expect(path?.status === 'ready' && path.howItWorks.join(' ')).toMatch(/time to live \(TTL\)/);
  });

  it('is left out of a finished Trace with no Hops', () => {
    expect(pathOf(trace({ phase: 'failed' }))).toBeUndefined();
    expect(pathOf(trace({ phase: 'ready' }))).toBeUndefined();
  });
});

/** A hostname behind two aliases, as a CDN-fronted site often is, with two A records and an AAAA. */
const ALIASED: NonNullable<WalkthroughTrace['dns']> = {
  resolver: 'Voyager API (us-east)',
  records: [
    { type: 'CNAME', value: 'www.example.com.cdn.example.net', ttl: null },
    { type: 'CNAME', value: 'edge-7.cdn.example.net', ttl: null },
    { type: 'A', value: '104.18.32.7', ttl: 300 },
    { type: 'A', value: '104.18.33.7', ttl: 300 },
    { type: 'AAAA', value: '2606:4700::6812:2007', ttl: 60 },
  ],
  destinationIp: '104.18.32.7',
  durationMs: 23.4,
};

/** As the API sends a reply it could not place: no location. */
const UNPLACED = {
  location: { city: null, country: null, point: null, accuracyRadiusKm: null },
  placement: { placed: false as const, reason: 'no-location' as const },
};
/** The Delegation Path for example.com, as recorded (reachable.json). */
const EXAMPLE_COM_PATH: DelegationPath = {
  referrals: [
    { zone: '.', server: 'l.root-servers.net', ip: '199.7.83.42', timeMs: 0, ...UNPLACED },
    { zone: 'com.', server: 'd.gtld-servers.net', ip: '192.31.80.30', timeMs: 11, ...UNPLACED },
  ],
  answer: { zone: 'example.com.', server: 'elliott.ns.cloudflare.com', ip: '162.159.44.228', timeMs: 3, alias: null, ...UNPLACED },
};

const dnsOf = (snapshot: WalkthroughTrace) => walkthrough(snapshot).find((lesson) => lesson.id === 'dns');
const dnsText = (lesson: ReturnType<typeof dnsOf>) => (lesson?.status === 'ready' ? lesson.whatHappened.join(' ') : '');

describe('the DNS Lesson', () => {
  it('follows the name through its aliases to the A record that became the Destination, with TTLs and the lookup time', () => {
    const dns = dnsOf(trace({ phase: 'tracing', dns: ALIASED, destination: { ip: '104.18.32.7', foundBy: 'dns' } }));

    expect(dns).toMatchObject({
      id: 'dns',
      title: 'DNS',
      status: 'ready',
      records: [
        { label: 'Name', value: 'example.com', destination: false },
        { label: 'CNAME', value: 'www.example.com.cdn.example.net', note: 'example.com is an alias for this name.', destination: false },
        { label: 'CNAME', value: 'edge-7.cdn.example.net', note: 'www.example.com.cdn.example.net is an alias for this name.', destination: false },
        { label: 'A', value: '104.18.32.7', note: 'IPv4 address, TTL 300 s.', destination: true },
        { label: 'A', value: '104.18.33.7', note: 'IPv4 address, TTL 300 s.', destination: false },
        { label: 'AAAA', value: '2606:4700::6812:2007', note: 'IPv6 address, TTL 60 s. Not traced: Voyager traces IPv4 only.', destination: false },
      ],
    });
    expect(dnsText(dns)).toBe(
      [
        'The Voyager server asked DNS for example.com and had the answer in 23\u00a0ms.',
        'example.com is an alias (a CNAME record) for www.example.com.cdn.example.net, which is an alias for edge-7.cdn.example.net, so DNS followed the aliases to edge-7.cdn.example.net for the addresses.',
        'It found 2 IPv4 addresses (A records) and 1 IPv6 address (an AAAA record). Voyager traces one IPv4 address, the first it may trace: 104.18.32.7 became the Destination.',
        'The answer for 104.18.32.7 came with a TTL of 300 seconds: resolvers may reuse it for that long before asking DNS again.',
        'The Voyager server asked, not the Probe that traces the Route. DNS can answer differently depending on where the question comes from, so a Probe elsewhere could have been given a different address.',
      ].join(' '),
    );
  });

  it('is looked up by the Voyager server, named by the resolver label, before the Origin is known', () => {
    expect(dnsOf(trace({ ...RESOLVED }))).toMatchObject({
      status: 'ready',
      byline: 'Looked up by the Voyager server: Voyager API (us-east)',
    });
  });

  it('gives one A record with no aliases plainly', () => {
    const text = dnsText(dnsOf(trace({ ...RESOLVED, origin: ORIGIN })));

    expect(text).toBe(
      [
        'The Voyager server asked DNS for example.com and had the answer in 14\u00a0ms.',
        'It found 1 IPv4 address (an A record): 93.184.215.14 became the Destination.',
        'The answer for 93.184.215.14 came with a TTL of 300 seconds: resolvers may reuse it for that long before asking DNS again.',
        'The Voyager server asked, not the Probe that traces the Route. DNS can answer differently depending on where the question comes from, so a Probe elsewhere could have been given a different address.',
      ].join(' '),
    );
  });

  it('claims no TTL the answer did not carry, and a lookup under a millisecond as such', () => {
    const dns = { ...DNS, durationMs: 0.3, records: [{ type: 'A' as const, value: '93.184.215.14', ttl: null }] };
    const lesson = dnsOf(trace({ ...RESOLVED, dns }));

    expect(dnsText(lesson)).toContain('had the answer in under 1\u00a0ms.');
    expect(dnsText(lesson)).not.toContain('TTL');
    expect(lesson).toMatchObject({ records: [{ label: 'Name' }, { label: 'A', note: 'IPv4 address.', destination: true }] });
  });

  it('says one second, not one seconds', () => {
    const dns = { ...DNS, records: [{ type: 'A' as const, value: '93.184.215.14', ttl: 1 }] };

    expect(dnsText(dnsOf(trace({ ...RESOLVED, dns })))).toContain('came with a TTL of 1 second:');
  });

  it('draws no contrast with a Probe when the Voyager server traced the Route itself', () => {
    const server = { ...ORIGIN, kind: 'server' as const, label: 'Voyager API (local)' };
    const text = dnsText(dnsOf(trace({ ...RESOLVED, origin: server })));

    expect(text).toContain('The Voyager server both asked DNS and traced the Route.');
    expect(text).not.toContain('Probe');
  });

  it('explains records, aliases and TTLs in "how it works", without mixing up the TTL of a packet', () => {
    const dns = dnsOf(trace({ ...RESOLVED }));
    const how = dns?.status === 'ready' ? dns.howItWorks.join(' ') : '';

    expect(how).toContain('CNAME');
    expect(how).toContain('AAAA');
    expect(how).toMatch(/not the TTL .* packet/);
  });

  it.each(['submitting', 'resolving', 'tracing'] as const)('waits for the DNS lookup while %s', (phase) => {
    expect(dnsOf(trace({ phase }))).toMatchObject({ title: 'DNS', status: 'waiting', reason: 'waiting for the DNS lookup' });
  });

  it('is left out for an IP-literal Target, which needed no lookup', () => {
    const literal = {
      target: { url: 'http://1.1.1.1/', hostname: '1.1.1.1', scheme: 'http' as const },
      destination: { ip: '1.1.1.1', foundBy: 'ipLiteral' as const },
    };

    expect(dnsOf(trace({ phase: 'tracing', ...literal }))).toBeUndefined();
    expect(dnsOf(trace({ phase: 'ready', ...literal }))).toBeUndefined();
  });

  it('is left out of a finished Trace with no DNS result', () => {
    expect(dnsOf(trace({ phase: 'failed' }))).toBeUndefined();
  });

  it('shows the Delegation Path as a timed ladder from a root server to the Answer, measured by the Probe', () => {
    const lesson = dnsOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN, delegationPath: EXAMPLE_COM_PATH }));

    expect(lesson).toMatchObject({
      delegation: {
        measuredBy: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
        replies: [
          { zone: 'root', server: 'l.root-servers.net', time: 'under 1 ms', note: 'Referred the Probe to the servers for .com.' },
          { zone: '.com', server: 'd.gtld-servers.net', time: '11 ms', note: 'Referred the Probe to the servers for example.com.' },
          { zone: 'example.com', server: 'elliott.ns.cloudflare.com', time: '3 ms', note: 'The Answer.' },
        ],
      },
    });
    expect(dnsText(lesson)).toContain(
      'The Probe also asked the name servers itself, one level at a time: a root server, then the servers for .com, then the servers for example.com, which gave the Answer.',
    );
  });

  it('says an anycast name server was answered by the nearest copy', () => {
    const anycast = { placement: { placed: false as const, reason: 'anycast' as const } };
    const referrals = EXAMPLE_COM_PATH.referrals.map((reply) => (reply.zone === '.' ? { ...reply, ...anycast } : reply));
    const path = { ...EXAMPLE_COM_PATH, referrals };
    const lesson = dnsOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN, delegationPath: path }));

    expect(lesson).toMatchObject({
      delegation: {
        replies: [
          { zone: 'root', note: 'Referred the Probe to the servers for .com. Answered by the nearest copy.' },
          { zone: '.com', note: 'Referred the Probe to the servers for example.com.' },
          { zone: 'example.com', note: 'The Answer.' },
        ],
      },
    });
  });

  it('ends the ladder on an alias Answer, whose own servers are not followed', () => {
    const aliased = { ...EXAMPLE_COM_PATH, answer: { ...EXAMPLE_COM_PATH.answer, alias: 'example.com.cdn.cloudflare.net' } };
    const lesson = dnsOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN, delegationPath: aliased }));

    expect(lesson).toMatchObject({
      delegation: {
        replies: [
          { zone: 'root' },
          { zone: '.com' },
          { zone: 'example.com', note: "An alias for example.com.cdn.cloudflare.net; its own servers aren't shown." },
        ],
      },
    });
    expect(dnsText(lesson)).toContain(
      'then the servers for example.com, which answered with an alias for example.com.cdn.cloudflare.net.',
    );
    expect(dnsText(lesson)).not.toContain('which gave the Answer');
  });

  it('names the Voyager server as the one that asked, when it measured the Delegation Path', () => {
    const server = { ...ORIGIN, kind: 'server' as const, label: 'Voyager API (local)' };
    const lesson = dnsOf(trace({ phase: 'ready', ...RESOLVED, origin: server, delegationPath: EXAMPLE_COM_PATH }));

    expect(lesson).toMatchObject({
      delegation: {
        measuredBy: 'Measured by the Voyager server: Voyager API (local)',
        replies: [
          { note: 'Referred the Voyager server to the servers for .com.' },
          { note: 'Referred the Voyager server to the servers for example.com.' },
          { note: 'The Answer.' },
        ],
      },
    });
    expect(dnsText(lesson)).toContain('The Voyager server also asked the name servers itself, one level at a time:');
    expect(dnsText(lesson)).not.toContain('The Probe also asked');
  });

  it('leaves the ladder out, with no error, when there is no Delegation Path', () => {
    const lesson = dnsOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN }));

    expect(lesson).toMatchObject({ status: 'ready', delegation: null });
    expect(dnsText(lesson)).not.toContain('name servers itself');
  });

  it('comes between the URL and the Path Lessons, and opens no Hop', () => {
    const lessons = walkthrough(trace({ phase: 'ready', ...RESOLVED, hops: ROUTE }));

    expect(lessons.map(({ id }) => id)).toEqual(['url', 'dns', 'path', 'round-trips', 'silent-hops', 'limits']);
    const dns = lessons[1];
    expect(dns?.status === 'ready' && lessonHop(dns)).toBeNull();
  });
});

/**
 * A recording played back to `ready`, as the page would hold it: the Hops as the API sends them
 * (Internal ones redacted, none enriched), for a hostname Target that DNS resolved to the recorded
 * Destination.
 */
function recorded(json: unknown): WalkthroughTrace {
  const recording = TraceRecording.parse(json);
  return trace({
    phase: 'ready',
    dns: { ...DNS, destinationIp: recording.destinationIp, records: [{ type: 'A', value: recording.destinationIp, ttl: 300 }] },
    destination: { ip: recording.destinationIp, foundBy: 'dns' },
    origin: recording.origin,
    hops: recording.hops.map((hop): Hop => {
      if (hop.kind === 'silent') return { ...hop, enriched: false };
      if (/^(10|192\.168|100\.64)\./.test(hop.ip)) return { index: hop.index, kind: 'internal', enriched: false, rtt: hop.rtt };
      return responding(hop.index, hop.ip, hop.rtt.avgMs);
    }),
  });
}

describe('the four Recordings', () => {
  it.each([
    ['reachable', reachable, 'Globalping probe, Ashburn, US (AS14618)', 'The Probe found 6 Hops on the way to 93.184.215.14. The Destination answered at Hop 6.', 6],
    ['mostly-silent', mostlySilent, 'Globalping probe, London, GB (AS20473)', 'The Probe found 6 Hops on the way to 198.51.100.7. The Destination answered at Hop 6.', 6],
    ['not-reached', notReached, 'Globalping probe, Frankfurt, DE (AS24940)', 'The Probe found 6 Hops on the way to 203.0.113.80. The Destination did not answer, so the Route ends at Hop 6, short of it.', null],
    ['origin-doubtful', originDoubtful, 'Globalping probe, Los Angeles, US (AS36352)', 'The Probe found 10 Hops on the way to 104.20.23.154. The Destination answered at Hop 10.', 10],
  ])('%s gives a URL, a DNS, a Path, a Round trips, a Silent hops and a Limits Lesson, the Path with its own Hop count and Destination', (_name, json, probe, text, focusHop) => {
    const lessons = walkthrough(recorded(json));

    // The Recordings carry no ASNs, as Enrichment adds them: no Networks Lesson here (#63).
    expect(lessons.map(({ id, status }) => `${id}:${status}`)).toEqual(['url:ready', 'dns:ready', 'path:ready', 'round-trips:ready', 'silent-hops:ready', 'limits:ready']);
    const path = lessons.find((lesson) => lesson.id === 'path');
    expect(path).toMatchObject({ byline: `Measured by the Probe: ${probe}`, focusHop });
    expect(textOf(path)).toBe(text);
  });
});

/** A Lesson list built by hand, to try the moves on more Lessons than #60 has. */
type Listed = { id: string; status: 'ready' } | { id: string; status: 'waiting' };
const BUILT: Listed[] = [
  { id: 'url', status: 'ready' },
  { id: 'path', status: 'waiting' },
  { id: 'later', status: 'ready' },
  { id: 'last', status: 'waiting' },
];

describe('moving between Lessons', () => {
  it('passes over a waiting Lesson to the ready one beyond it, in both directions', () => {
    expect(adjacentReadyLesson(BUILT, 'url', 1)?.id).toBe('later');
    expect(adjacentReadyLesson(BUILT, 'later', -1)?.id).toBe('url');
  });

  it('has nothing before the first ready Lesson, nor after the last one', () => {
    expect(adjacentReadyLesson(BUILT, 'url', -1)).toBeNull();
    expect(adjacentReadyLesson(BUILT, 'later', 1)).toBeNull();
  });

  it('moves to the next and the previous ready Lesson of a real Walkthrough', () => {
    const ready = walkthrough(trace({ phase: 'tracing', hops: ROUTE }));

    expect(adjacentReadyLesson(ready, 'url', 1)?.id).toBe('path');
    expect(adjacentReadyLesson(ready, 'path', 1)?.id).toBe('silent-hops');
    expect(adjacentReadyLesson(ready, 'silent-hops', 1)).toBeNull();
    expect(adjacentReadyLesson(ready, 'path', -1)?.id).toBe('url');
  });

  it('says what follows a Lesson: a ready one, one still waiting, or the end', () => {
    expect(whatFollows(BUILT, 'url')).toEqual({ to: 'lesson', lesson: { id: 'later', status: 'ready' } });
    expect(whatFollows(BUILT, 'later')).toEqual({ to: 'waiting' });
    expect(whatFollows(BUILT.slice(0, 3), 'later')).toEqual({ to: 'end' });
  });
});

describe('finding a ready Lesson', () => {
  it('finds the first ready Lesson, or none while every Lesson waits', () => {
    expect(firstReadyLesson(BUILT)?.id).toBe('url');
    expect(firstReadyLesson(BUILT.slice(1, 2))).toBeNull();
    expect(firstReadyLesson([])).toBeNull();
  });

  it('finds a Lesson by id only when it is ready', () => {
    expect(readyLesson(BUILT, 'later')?.id).toBe('later');
    expect(readyLesson(BUILT, 'path')).toBeNull();
    expect(readyLesson(BUILT, 'missing')).toBeNull();
  });
});

/** The `reachable` Recording's HTTP Check: TCP, TLS, first byte and download add up to the total. */
const CHECK: HttpCheck = {
  outcome: 'ok',
  statusCode: 200,
  redirectLocation: null,
  timings: { totalMs: 41, dnsMs: null, tcpMs: 4, tlsMs: 12, firstByteMs: 21, downloadMs: 4 },
  protocol: 'HTTP/2',
};
const httpOf = (snapshot: WalkthroughTrace) => walkthrough(snapshot).find((lesson) => lesson.id === 'http');

describe('the HTTP Lesson', () => {
  it('waits for the HTTP Check while the Trace runs', () => {
    expect(httpOf(trace({ phase: 'tracing', ...RESOLVED, hops: ROUTE }))).toMatchObject({
      title: 'HTTP',
      status: 'waiting',
      reason: 'waiting for the HTTP Check',
    });
  });

  it('is left out of a finished Trace with no HTTP Check', () => {
    expect(httpOf(trace({ phase: 'ready', ...RESOLVED, hops: ROUTE }))).toBeUndefined();
    expect(httpOf(trace({ phase: 'failed' }))).toBeUndefined();
  });

  it('is ready once the HTTP Check arrives, measured by the Probe, and focuses no Hop', () => {
    const http = httpOf(trace({ phase: 'tracing', ...RESOLVED, origin: ORIGIN, hops: ROUTE, httpCheck: CHECK }));

    expect(http).toMatchObject({
      status: 'ready',
      byline: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
    });
    expect(http?.status === 'ready' && lessonHop(http)).toBeNull();
  });
});

/** The HTTP Lesson of a `ready` Trace whose Destination answered at Hop 4 with a 3.6 ms average RTT. */
function readyHttp(overrides: Partial<WalkthroughTrace> = {}): HttpLesson {
  const http = httpOf(trace({ phase: 'ready', ...RESOLVED, origin: ORIGIN, hops: ROUTE, httpCheck: CHECK, ...overrides }));
  if (http?.status !== 'ready') throw new Error('the HTTP Lesson is not ready');
  return http as HttpLesson;
}
const said = (lesson: HttpLesson) => lesson.whatHappened.join(' ');
const withCheck = (check: Partial<HttpCheck>, timings: Partial<HttpCheck['timings']> = {}) => ({
  httpCheck: { ...CHECK, ...check, timings: { ...CHECK.timings, ...timings } },
});

describe('the HTTP Lesson waterfall', () => {
  it('draws TCP, TLS, waiting for first byte and download to scale, in that order, adding up to the whole bar', () => {
    const { waterfall } = readyHttp();

    expect(waterfall?.totalMs).toBe(41);
    expect(waterfall?.segments.map(({ label, ms }) => `${label} ${ms}`)).toEqual([
      'TCP connect 4',
      'TLS handshake 12',
      'Waiting for first byte 21',
      'Download 4',
    ]);
    const [tcp, tls, firstByte, download] = waterfall?.segments ?? [];
    expect(tcp?.start).toBe(0);
    expect(tcp?.width).toBeCloseTo(4 / 41);
    expect(tls?.start).toBeCloseTo(4 / 41);
    expect(firstByte?.start).toBeCloseTo(16 / 41);
    expect(download?.start).toBeCloseTo(37 / 41);
    expect((download?.start ?? 0) + (download?.width ?? 0)).toBeCloseTo(1);
  });

  it('draws no DNS time, and leaves out a timing the Probe did not measure', () => {
    const { waterfall } = readyHttp(withCheck({}, { dnsMs: 7, tlsMs: null, totalMs: 29 }));

    expect(waterfall?.segments.map(({ label }) => label)).toEqual(['TCP connect', 'Waiting for first byte', 'Download']);
    expect(waterfall?.totalMs).toBe(29);
  });

  it('marks one round trip, the Destination Hop\'s average RTT, on the same scale', () => {
    expect(readyHttp().waterfall?.roundTrip).toEqual({ ms: 3.6, at: 3.6 / 41 });
  });

  it('compares the TCP handshake with the average round trip the traceroute measured', () => {
    expect(said(readyHttp())).toContain(
      'The TCP handshake took 4 ms, about one round trip, matching the 3.6 ms average round trip the traceroute measured to the Destination.',
    );
  });

  it('drops the comparison with the tick when the round trip is longer than the whole bar', () => {
    const lesson = readyHttp(withCheck({}, { totalMs: 3, tcpMs: 1, tlsMs: 1, firstByteMs: 1, downloadMs: 0 }));

    expect(lesson.waterfall?.roundTrip).toBeNull();
    expect(said(lesson)).not.toContain('round trip');
  });

  it('says the longest part was waiting for the first byte, from the request to the start of the response', () => {
    expect(said(readyHttp())).toContain(
      'The longest part was waiting for the first byte: from sending the HTTP request until the response began to arrive.',
    );
  });

  it('describes waiting for the first byte without calling it the longest when it was not', () => {
    const text = said(readyHttp(withCheck({}, { firstByteMs: 2, totalMs: 22 })));

    expect(text).toContain('Waiting for the first byte ran from sending the HTTP request until the response began to arrive.');
    expect(text).not.toContain('longest');
  });

  it('says so plainly when the parts do not add up to the total the Probe reported', () => {
    expect(said(readyHttp(withCheck({}, { totalMs: 30 })))).toContain('The parts add up to 41 ms; the Probe reported 30 ms in all.');
    expect(said(readyHttp())).not.toContain('in all');
  });

  it('says how many round trips a TCP handshake far from one took, without saying it matches', () => {
    const text = said(readyHttp(withCheck({}, { tcpMs: 30 })));

    expect(text).toContain('The TCP handshake took 30 ms, about 8 times the 3.6 ms average round trip the traceroute measured to the Destination.');
    expect(text).not.toContain('matching');
  });

  it('gives the TLS handshake as about N round trips, rounded, and never a TLS version', () => {
    const lesson = readyHttp();

    expect(said(lesson)).toContain('The TLS handshake took 12 ms, about 3 round trips.');
    expect([...lesson.whatHappened, ...lesson.howItWorks].join(' ')).not.toMatch(/TLS ?(1\.[0-3]|v\d)/i);
  });

  it('counts a TLS handshake shorter than a round trip as one', () => {
    expect(said(readyHttp(withCheck({}, { tlsMs: 1 })))).toContain('The TLS handshake took 1 ms, about one round trip.');
  });

  it('says an http Target had no TLS handshake, as nothing is encrypted', () => {
    const lesson = readyHttp({
      target: { url: 'http://example.com/', hostname: 'example.com', scheme: 'http' },
      ...withCheck({}, { tlsMs: null }),
    });

    expect(said(lesson)).toContain('There was no TLS handshake: http is not encrypted.');
  });
});

describe('the HTTP Lesson leaves out the round trip where it could mislead', () => {
  it.each([
    ['the Destination was not reached', { hops: ROUTE.slice(0, 3) }],
    [
      'the Probe may have reached a different IP (HOST_OVERRIDE_UNSUPPORTED)',
      { warnings: [{ code: 'HOST_OVERRIDE_UNSUPPORTED' as const, message: 'The Probe may have reached another IP.', at: '2026-12-13T10:00:00.000Z' }] },
    ],
  ])('has no tick and no comparison when %s', (_case, overrides) => {
    const lesson = readyHttp(overrides);

    expect(lesson.waterfall?.roundTrip).toBeNull();
    expect(lesson.waterfall?.segments).toHaveLength(4);
    expect(said(lesson)).not.toContain('round trip');
    // Their times are in the waterfall's list: the text does not repeat them.
    expect(said(lesson)).not.toContain('handshake took');
  });

  it('says a Probe handed the hostname, not the IP, looked the name up itself (HOST_OVERRIDE_UNSUPPORTED)', () => {
    const lesson = readyHttp({
      warnings: [{ code: 'HOST_OVERRIDE_UNSUPPORTED' as const, message: 'The Probe may have reached another IP.', at: '2026-12-13T10:00:00.000Z' }],
    });
    const how = lesson.howItWorks.join(' ');

    expect(how).toContain('The Probe could not be handed the Destination IP, so it was given the hostname and looked it up itself: it may have reached a different address.');
    expect(how).not.toContain('was given the Destination IP');
  });

  it('says the Probe was given the Destination IP otherwise', () => {
    expect(readyHttp().howItWorks.join(' ')).toContain('The Probe was given the Destination IP, so the HTTP Check did no DNS lookup of its own.');
  });
});

describe('the HTTP Lesson names who measured it', () => {
  const server = { ...ORIGIN, kind: 'server' as const, label: 'Voyager API (local)' };
  const noResponse = withCheck({ outcome: 'failed', statusCode: null, protocol: null }, { totalMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null });

  it('names the Voyager server, never the Probe, when it traced the Route itself', () => {
    const lessons = [readyHttp({ origin: server, ...withCheck({ protocol: null }) }), readyHttp({ origin: server, ...noResponse })];

    for (const lesson of lessons) {
      expect([...lesson.whatHappened, ...lesson.howItWorks].join(' ')).not.toContain('Probe');
    }
    expect(said(lessons[0] as HttpLesson)).toContain('The Voyager server did not report which version of HTTP it used.');
    expect(said(lessons[1] as HttpLesson)).toContain('The Voyager server could not open the connection');
  });
});

describe('the HTTP Lesson explains the response', () => {
  it('explains a success and the protocol', () => {
    const text = said(readyHttp());

    expect(text).toContain('The response was status 200: success, the page was sent back.');
    expect(text).toContain('It came over HTTP/2, which carries many requests at once over one connection.');
  });

  it('shows a redirect without following it', () => {
    const text = said(readyHttp(withCheck({ statusCode: 301, redirectLocation: 'https://www.example.net/', protocol: 'HTTP/1.1' })));

    expect(text).toContain(
      'The response was status 301: a redirect to https://www.example.net/. Voyager shows it but does not follow it, so these timings are for this first response only.',
    );
    expect(text).toContain('It came over HTTP/1.1, which carries one request at a time on a connection.');
  });

  it.each([
    [404, 'The response was status 404: the website answered, but refused what was asked for or could not find it.'],
    [503, 'The response was status 503: the website answered with an error of its own.'],
  ])('explains status %i', (statusCode, sentence) => {
    expect(said(readyHttp(withCheck({ statusCode })))).toContain(sentence);
  });

  it('says when the Probe did not report the protocol', () => {
    expect(said(readyHttp(withCheck({ protocol: null })))).toContain('The Probe did not report which version of HTTP it used.');
  });
});

describe('the HTTP Lesson for an HTTP Check that got no response', () => {
  it.each([
    [
      'timeout' as const,
      'No response in time: the HTTP Check timed out.',
      'The Probe sent the HTTP request, but no complete response came back in time, so there is no breakdown of the time to show.',
    ],
    [
      'failed' as const,
      'No response: the connection or TLS handshake failed.',
      'The Probe could not open the connection, or could not finish the TLS handshake, so no HTTP request was answered and there is no breakdown of the time to show.',
    ],
  ])('a %s check gets a short version with no waterfall', (outcome, status, meaning) => {
    const lesson = readyHttp(withCheck({ outcome, statusCode: null, protocol: null }, { totalMs: null, tcpMs: null, tlsMs: null, firstByteMs: null, downloadMs: null }));

    expect(lesson.waterfall).toBeNull();
    expect(lesson.whatHappened).toEqual([status, meaning]);
    expect(lesson.howItWorks.join(' ')).toContain('times out');
  });
});

describe('the HTTP Lesson on the four Recordings', () => {
  /** A Recording played to `ready` with its HTTP Check. */
  const withItsCheck = (json: unknown) => ({ ...recorded(json), httpCheck: TraceRecording.parse(json).httpCheck });
  const httpLessonOf = (json: unknown) => {
    const http = httpOf(withItsCheck(json));
    if (http?.status !== 'ready') throw new Error('the HTTP Lesson is not ready');
    return http as HttpLesson;
  };

  it('reachable: TCP matches the 3.6 ms round trip, and TLS is about 3 round trips', () => {
    const lesson = httpLessonOf(reachable);

    expect(lesson.whatHappened).toEqual([
      'The response was status 200: success, the page was sent back.',
      'It came over HTTP/2, which carries many requests at once over one connection.',
      'The TCP handshake took 4 ms, about one round trip, matching the 3.6 ms average round trip the traceroute measured to the Destination.',
      'The TLS handshake took 12 ms, about 3 round trips.',
      'The longest part was waiting for the first byte: from sending the HTTP request until the response began to arrive.',
    ]);
    expect(lesson.waterfall).toMatchObject({ totalMs: 41, roundTrip: { ms: 3.6 } });
  });

  it('mostly-silent: TCP matches the 75 ms round trip, and the bar is drawn to the sum of its parts, which the text says is not the total', () => {
    const lesson = httpLessonOf(mostlySilent);

    expect(said(lesson)).toContain('The TCP handshake took 75 ms, about one round trip, matching the 75 ms average round trip the traceroute measured to the Destination.');
    expect(said(lesson)).toContain('The TLS handshake took 151 ms, about 2 round trips.');
    expect(said(lesson)).toContain('The parts add up to 461 ms; the Probe reported 310 ms in all.');
    expect(lesson.waterfall?.totalMs).toBe(461);
  });

  it('not-reached: a redirect, with no round-trip comparison', () => {
    const lesson = httpLessonOf(notReached);

    expect(said(lesson)).toContain('a redirect to https://www.example.net/');
    expect(lesson.waterfall?.roundTrip).toBeNull();
    expect(said(lesson)).not.toContain('round trip');
  });

  it('origin-doubtful: the round trip is given to a tenth of a ms', () => {
    const lesson = httpLessonOf(originDoubtful);

    expect(said(lesson)).toContain('The TCP handshake took 13 ms, about one round trip, matching the 13.2 ms average round trip the traceroute measured to the Destination.');
    expect(said(lesson)).toContain('The TLS handshake took 23 ms, about 2 round trips.');
    expect(said(lesson)).toContain('The Probe did not report which version of HTTP it used.');
  });
});
