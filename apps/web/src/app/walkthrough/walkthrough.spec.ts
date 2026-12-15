import { type Hop, type Target, TraceRecording } from '@voyager/contracts';
import mostlySilent from '../../../../../packages/contracts/fixtures/recordings/mostly-silent.json';
import notReached from '../../../../../packages/contracts/fixtures/recordings/not-reached.json';
import originDoubtful from '../../../../../packages/contracts/fixtures/recordings/origin-doubtful.json';
import reachable from '../../../../../packages/contracts/fixtures/recordings/reachable.json';
import {
  type WalkthroughTrace,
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
    destination: null,
    origin: null,
    hops: [],
    summary: null,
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
      measuredBy: null,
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
      measuredBy: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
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

    expect(pathOf(trace({ phase: 'tracing', origin: server, hops: ROUTE }))).toMatchObject({
      measuredBy: 'Measured by the Voyager server: Voyager API (local)',
    });
  });

  it('claims no measurer until the Origin is known', () => {
    expect(pathOf(trace({ phase: 'tracing', hops: ROUTE }))).toMatchObject({ status: 'ready', measuredBy: null });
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
        { label: 'A', value: '104.18.32.7', note: 'IPv4 address, TTL 300 s. The Destination: the address traced.', destination: true },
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
      measuredBy: 'Looked up by the Voyager server: Voyager API (us-east)',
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
    expect(lesson).toMatchObject({ records: [{ label: 'Name' }, { label: 'A', note: 'IPv4 address. The Destination: the address traced.' }] });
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

  it('comes between the URL and the Path Lessons, and opens no Hop', () => {
    const lessons = walkthrough(trace({ phase: 'ready', ...RESOLVED, hops: ROUTE }));

    expect(lessons.map(({ id }) => id)).toEqual(['url', 'dns', 'path', 'round-trips', 'silent-hops']);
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
  ])('%s gives a URL, a DNS, a Path, a Round trips and a Silent hops Lesson, the Path with its own Hop count and Destination', (_name, json, probe, text, focusHop) => {
    const lessons = walkthrough(recorded(json));

    // The Recordings carry no ASNs, as Enrichment adds them: no Networks Lesson here (#63).
    expect(lessons.map(({ id, status }) => `${id}:${status}`)).toEqual(['url:ready', 'dns:ready', 'path:ready', 'round-trips:ready', 'silent-hops:ready']);
    const path = lessons.find((lesson) => lesson.id === 'path');
    expect(path).toMatchObject({ measuredBy: `Measured by the Probe: ${probe}`, focusHop });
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
