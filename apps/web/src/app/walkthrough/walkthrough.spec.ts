import { type Hop, type Target, TraceRecording } from '@voyager/contracts';
import mostlySilent from '../../../../../packages/contracts/fixtures/recordings/mostly-silent.json';
import notReached from '../../../../../packages/contracts/fixtures/recordings/not-reached.json';
import originDoubtful from '../../../../../packages/contracts/fixtures/recordings/origin-doubtful.json';
import reachable from '../../../../../packages/contracts/fixtures/recordings/reachable.json';
import { type WalkthroughTrace, nextReadyLesson, walkthrough } from './walkthrough';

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
      focusHop: null,
      urlParts: [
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
    const [url] = walkthrough(trace({ target: { url: 'http://1.1.1.1/', hostname: '1.1.1.1', scheme: 'http' } }));

    expect(url).toMatchObject({
      status: 'ready',
      urlParts: [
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
        { id: 'path', status: 'waiting' },
      ]);
      expect(lessons[1]).toMatchObject({ title: 'Path', reason: 'waiting for the Route' });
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
    const path = pathOf(trace({ phase: 'tracing', dns: DNS, origin: ORIGIN, hops: ROUTE.slice(0, 2) }));

    expect(path).toMatchObject({
      status: 'ready',
      measuredBy: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
      focusHop: null,
    });
    expect(textOf(path)).toContain('So far the Probe has found 2 Hops on the way to 93.184.215.14.');
  });

  it('fills in as more Hops arrive, and focuses the Destination Hop once it answers', () => {
    const path = pathOf(trace({ phase: 'tracing', dns: DNS, origin: ORIGIN, hops: ROUTE }));

    expect(path).toMatchObject({ focusHop: 4 });
    expect(textOf(path)).toContain('So far the Probe has found 4 Hops on the way to 93.184.215.14.');
    expect(textOf(path)).toContain('The Destination answered at Hop 4.');
  });

  it('gives the whole Route once tracing is over', () => {
    const path = pathOf(trace({ phase: 'ready', dns: DNS, origin: ORIGIN, hops: ROUTE }));

    expect(textOf(path)).toContain('The Probe found 4 Hops on the way to 93.184.215.14.');
    expect(textOf(path)).toContain('The Destination answered at Hop 4.');
  });

  it('says one Hop, not one Hops', () => {
    const path = pathOf(trace({ phase: 'tracing', dns: DNS, hops: ROUTE.slice(0, 1) }));

    expect(textOf(path)).toContain('So far the Probe has found 1 Hop on the way to 93.184.215.14.');
  });

  it('focuses nothing and says so when the Destination never answered', () => {
    const path = pathOf(trace({ phase: 'ready', dns: DNS, origin: ORIGIN, hops: ROUTE.slice(0, 3) }));

    expect(path).toMatchObject({ focusHop: null });
    expect(textOf(path)).toContain('The Destination did not answer, so the Route ends at Hop 3, short of it.');
  });

  it('uses the IP-literal Target as the Destination, with no DNS', () => {
    const path = pathOf(
      trace({
        phase: 'tracing',
        target: { url: 'http://93.184.215.14/', hostname: '93.184.215.14', scheme: 'http' },
        hops: ROUTE,
      }),
    );

    expect(path).toMatchObject({ focusHop: 4 });
  });

  it('names the Voyager server when it traced the Route itself, and the Probe when the Origin is not known yet', () => {
    const server = { ...ORIGIN, kind: 'server' as const, label: 'Voyager API (local)' };

    expect(pathOf(trace({ phase: 'tracing', origin: server, hops: ROUTE }))).toMatchObject({
      measuredBy: 'Measured by the Voyager server: Voyager API (local)',
    });
    expect(pathOf(trace({ phase: 'tracing', hops: ROUTE }))).toMatchObject({ measuredBy: 'Measured by the Probe' });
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
  ])('%s gives a URL and a Path Lesson with its own Hop count and Destination', (_name, json, probe, text, focusHop) => {
    const lessons = walkthrough(recorded(json));

    expect(lessons.map(({ id, status }) => `${id}:${status}`)).toEqual(['url:ready', 'path:ready']);
    const path = lessons[1];
    expect(path).toMatchObject({ measuredBy: `Measured by the Probe: ${probe}`, focusHop });
    expect(textOf(path)).toBe(text);
  });
});

describe('stepping between Lessons', () => {
  it('skips a Lesson still waiting, in both directions', () => {
    const waiting = walkthrough(trace({ phase: 'tracing' }));

    expect(nextReadyLesson(waiting, 'url', 1)).toBeNull();
    expect(nextReadyLesson(waiting, 'url', -1)).toBeNull();
  });

  it('steps to the next and the previous ready Lesson', () => {
    const ready = walkthrough(trace({ phase: 'tracing', hops: ROUTE }));

    expect(nextReadyLesson(ready, 'url', 1)?.id).toBe('path');
    expect(nextReadyLesson(ready, 'path', 1)).toBeNull();
    expect(nextReadyLesson(ready, 'path', -1)?.id).toBe('url');
  });
});
