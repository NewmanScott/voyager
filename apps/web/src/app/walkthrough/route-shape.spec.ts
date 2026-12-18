import { type Hop, type NetworkInfo, type Origin, type Target, TraceRecording } from '@voyager/contracts';
import mostlySilent from '../../../../../packages/contracts/fixtures/recordings/mostly-silent.json';
import notReached from '../../../../../packages/contracts/fixtures/recordings/not-reached.json';
import originDoubtful from '../../../../../packages/contracts/fixtures/recordings/origin-doubtful.json';
import reachable from '../../../../../packages/contracts/fixtures/recordings/reachable.json';
import { hopExplanations } from './hop-explanations';
import type { WalkthroughTrace } from './lesson';
import { type Lesson, lessonHop, walkthrough } from './walkthrough';

/** The Silent hops and Networks Lessons (#63): the shape of the Route. */

const EXAMPLE: Target = { url: 'https://example.com/', hostname: 'example.com', scheme: 'https' };
const DESTINATION = '93.184.215.14';
const ORIGIN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Frankfurt, DE (AS24940)',
  network: { asn: 24940, organisation: 'Hetzner Online GmbH' },
  location: { city: 'Frankfurt', country: 'DE', point: { lat: 50.11, lng: 8.68 }, accuracyRadiusKm: 20 },
};

function trace(overrides: Partial<WalkthroughTrace> = {}): WalkthroughTrace {
  return {
    phase: 'ready',
    target: EXAMPLE,
    dns: null,
    delegationPath: null,
    destination: { ip: DESTINATION, foundBy: 'dns' },
    origin: ORIGIN,
    hops: [],
    summary: null,
    httpCheck: null,
    warnings: [],
    failure: null,
    anycast: false,
    ...overrides,
  };
}

const rtt = (avgMs: number) => ({ minMs: avgMs - 0.2, avgMs, maxMs: avgMs + 0.3, samples: 3 });
const NO_NETWORK: NetworkInfo = { asn: null, organisation: null };

function responding(index: number, ip: string, network: NetworkInfo = NO_NETWORK, lossPercent = 0): Hop {
  return {
    index, kind: 'responding', enriched: true, ip, hostname: null, rtt: rtt(index * 2), lossPercent, network,
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'no-location' },
  };
}
const silent = (index: number): Hop => ({ index, kind: 'silent', enriched: false, lossPercent: 100 });
const internal = (index: number): Hop => ({ index, kind: 'internal', enriched: false, rtt: rtt(0.5) });

function lessonOf(snapshot: WalkthroughTrace, id: Lesson['id']): Lesson | undefined {
  return walkthrough(snapshot).find((lesson) => lesson.id === id);
}
const textOf = (lesson: Lesson | undefined) => (lesson?.status === 'ready' ? lesson.whatHappened.join(' ') : '');
const howOf = (lesson: Lesson | undefined) => (lesson?.status === 'ready' ? lesson.howItWorks.join(' ') : '');

describe('the Silent hops Lesson', () => {
  const ROUTE = [internal(1), responding(2, '52.93.28.155'), silent(3), silent(4), responding(5, DESTINATION)];

  it("counts this Route's Silent and Internal Hops, measured by the Probe, and focuses the first of them", () => {
    const lesson = lessonOf(trace({ hops: ROUTE }), 'silent-hops');

    expect(lesson).toMatchObject({
      status: 'ready',
      title: 'Silent hops',
      byline: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
      focusHop: 1,
    });
    expect(textOf(lesson)).toContain('Of the 5 Hops the Probe found, 2 were Silent and 1 was Internal.');
  });

  it('is ready as soon as a Silent Hop arrives, its counts filling in while tracing', () => {
    const lesson = lessonOf(trace({ phase: 'tracing', hops: ROUTE.slice(1, 3) }), 'silent-hops');

    expect(lesson).toMatchObject({ status: 'ready', focusHop: 3 });
    expect(textOf(lesson)).toContain('Of the 2 Hops the Probe has found so far, 1 was Silent.');
  });

  it.each(['submitting', 'resolving', 'tracing'] as const)(
    'waits for the Route while %s with no Silent or Internal Hop yet',
    (phase) => {
      expect(lessonOf(trace({ phase, hops: [responding(1, '52.93.28.155')] }), 'silent-hops')).toMatchObject({
        status: 'waiting',
        title: 'Silent hops',
        reason: 'waiting for the Route',
      });
    },
  );

  it.each(['enriching', 'ready', 'failed'] as const)('is left out of a Route where every Hop answered, once %s', (phase) => {
    expect(lessonOf(trace({ phase, hops: [responding(1, '52.93.28.155'), responding(2, DESTINATION)] }), 'silent-hops')).toBeUndefined();
  });

  it('shows the packets passed a Silent Hop when a later Hop answered', () => {
    const lesson = lessonOf(trace({ hops: ROUTE }), 'silent-hops');

    expect(textOf(lesson)).toContain(
      'Hop 3 never answered, yet Hop 5 beyond it did, so the packets passed through Hop 3: it forwarded them without replying.',
    );
  });

  it('shows the packets passed a Hop with loss when a later Hop answered', () => {
    const hops = [internal(1), responding(2, '62.115.123.12', NO_NETWORK, 66.7), silent(3), responding(4, DESTINATION)];
    const lesson = lessonOf(trace({ hops }), 'silent-hops');

    // Hop 2 is the first Hop with loss, so it is the example, not the Silent Hop 3 after it.
    expect(textOf(lesson)).toContain(
      "Hop 2 left 66.7 % of the Probe's packets unanswered, yet Hop 4 beyond it answered, so the packets got through Hop 2: it only replied to fewer of them.",
    );
    expect(textOf(lesson)).not.toContain('Hop 3 never answered');
  });

  it('names the Voyager server, never the Probe, when it traced the Route itself', () => {
    const server: Origin = { ...ORIGIN, kind: 'server', label: 'Voyager API (local)' };
    const hops = [internal(1), responding(2, '62.115.123.12', NO_NETWORK, 66.7), silent(3), responding(4, DESTINATION)];
    const text = textOf(lessonOf(trace({ origin: server, hops }), 'silent-hops'));

    expect(text).toContain('Of the 4 Hops the Voyager server found, 1 was Silent and 1 was Internal.');
    expect(text).toContain("Hop 2 left 66.7 % of the Voyager server's packets unanswered");
    expect(text).not.toContain('Probe');
  });

  it("can't tell what happened to a Route that ends in Silent Hops", () => {
    const lesson = lessonOf(trace({ hops: [responding(1, '52.93.28.155'), silent(2), silent(3)] }), 'silent-hops');

    expect(textOf(lesson)).toContain(
      'The last 2 Hops never answered and no Hop after them did, so traceroute cannot tell whether the packets were dropped there or only went unanswered.',
    );
    expect(textOf(lesson)).not.toContain('beyond it');
  });

  it('says nothing yet about a silent tail while tracing, as later Hops may still answer', () => {
    const lesson = lessonOf(trace({ phase: 'tracing', hops: [responding(1, '52.93.28.155'), silent(2)] }), 'silent-hops');

    expect(textOf(lesson)).not.toContain('cannot tell');
  });

  it('says an Internal Hop has a private address that Voyager hides', () => {
    expect(textOf(lessonOf(trace({ hops: ROUTE }), 'silent-hops'))).toContain(
      'Hop 1 has a private address, used only inside one network, so Voyager hides it and shows only its round-trip time.',
    );
    expect(textOf(lessonOf(trace({ hops: [internal(1), internal(2), responding(3, DESTINATION)] }), 'silent-hops'))).toContain(
      'Hops 1 and 2 have private addresses, used only inside one network, so Voyager hides them and shows only their round-trip times.',
    );
  });

  it('explains rate-limited replies, harmless mid-Route loss and private address ranges', () => {
    const how = howOf(lessonOf(trace({ hops: ROUTE }), 'silent-hops'));

    expect(how).toContain('time exceeded');
    expect(how).toMatch(/limit how many replies/);
    expect(how).toMatch(/loss at one Hop in the middle of a Route usually means nothing/);
    expect(how).toContain('192.168.0.0/16');
  });

  it('opens its first Silent or Internal Hop', () => {
    const lesson = lessonOf(trace({ hops: ROUTE.slice(1) }), 'silent-hops');

    expect(lesson?.status === 'ready' && lessonHop(lesson)).toBe(3);
  });
});

describe('the Networks Lesson', () => {
  const HETZNER: NetworkInfo = { asn: 24940, organisation: 'Hetzner Online GmbH' };
  const ARELION: NetworkInfo = { asn: 1299, organisation: 'Arelion Sweden AB' };
  const EDGECAST: NetworkInfo = { asn: 15133, organisation: null };
  const ROUTE = [
    internal(1),
    responding(2, '213.239.229.1', HETZNER),
    responding(3, '213.239.229.9', { asn: 24940, organisation: 'Hetzner Online' }),
    silent(4),
    responding(5, '62.115.123.12', ARELION),
    responding(6, '62.115.44.1', NO_NETWORK),
    responding(7, DESTINATION, EDGECAST),
  ];

  it('lists the networks the Route crossed, in order, named by organisation or ASN alone, measured by the Probe', () => {
    const lesson = lessonOf(trace({ hops: ROUTE }), 'networks');

    expect(lesson).toMatchObject({
      status: 'ready',
      title: 'Networks',
      byline: 'Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)',
      networks: [
        { hop: 2, name: 'Hetzner Online GmbH (AS24940)' },
        { hop: 5, name: 'Arelion Sweden AB (AS1299)' },
        { hop: 7, name: 'AS15133' },
      ],
    });
    expect(textOf(lesson)).toContain('The Route passed through 3 networks, handed from one to the next 2 times: at Hop 5 and at Hop 7.');
  });

  it('counts a change by ASN only, passing over Silent and Internal Hops and Hops with no ASN', () => {
    // Hop 3's organisation is spelled differently under the same ASN; Hops 4 and 6 sit between networks.
    const lesson = lessonOf(trace({ hops: ROUTE }), 'networks');

    expect(lesson?.status === 'ready' && lesson.id === 'networks' && lesson.networks.map(({ hop }) => hop)).toEqual([2, 5, 7]);
  });

  it('focuses the first Hop where the ASN changes', () => {
    const lesson = lessonOf(trace({ hops: ROUTE }), 'networks');

    expect(lesson).toMatchObject({ focusHop: 5 });
    expect(lesson?.status === 'ready' && lessonHop(lesson)).toBe(5);
  });

  it('says so, and focuses nothing, when the Route stays in one network', () => {
    const lesson = lessonOf(trace({ hops: ROUTE.slice(0, 3) }), 'networks');

    expect(lesson).toMatchObject({ status: 'ready', focusHop: null, networks: [{ hop: 2, name: 'Hetzner Online GmbH (AS24940)' }] });
    expect(textOf(lesson)).toContain('Every answering Hop with a known network belonged to one network: Hetzner Online GmbH (AS24940).');
  });

  it('says one crossing, not one times', () => {
    expect(textOf(lessonOf(trace({ hops: ROUTE.slice(0, 5) }), 'networks'))).toContain(
      'The Route passed through 2 networks, handed from one to the next once: at Hop 5.',
    );
  });

  it.each(['submitting', 'resolving', 'tracing', 'enriching'] as const)('waits for network names while %s', (phase) => {
    expect(lessonOf(trace({ phase, hops: ROUTE }), 'networks')).toMatchObject({
      status: 'waiting',
      title: 'Networks',
      reason: 'waiting for network names',
    });
  });

  it('is left out of a finished Route where no Hop has a known network', () => {
    expect(lessonOf(trace({ hops: [internal(1), silent(2), responding(3, DESTINATION)] }), 'networks')).toBeUndefined();
    expect(lessonOf(trace({ phase: 'failed', hops: [] }), 'networks')).toBeUndefined();
  });

  it('explains autonomous systems, how networks hand packets over, and which Hops are counted', () => {
    const how = howOf(lessonOf(trace({ hops: ROUTE }), 'networks'));

    expect(how).toContain('autonomous system (AS)');
    expect(how).toContain('BGP');
    expect(how).toMatch(/Silent and Internal Hops have no address to look up/);
  });
});

/**
 * A Recording played back to `ready` as the page holds it: Internal Hops redacted, each Hop's own
 * loss kept, and every public Hop given a network by `asnOf`, as Enrichment would.
 */
function recorded(json: unknown, asnOf: (ip: string) => number | null = () => null): WalkthroughTrace {
  const recording = TraceRecording.parse(json);
  return trace({
    destination: { ip: recording.destinationIp, foundBy: 'dns' },
    origin: recording.origin,
    hops: recording.hops.map((hop): Hop => {
      if (hop.kind === 'silent') return silent(hop.index);
      if (/^(10|192\.168|100\.64)\./.test(hop.ip)) return internal(hop.index);
      return responding(hop.index, hop.ip, { asn: asnOf(hop.ip), organisation: null }, hop.lossPercent ?? 0);
    }),
  });
}

describe('the four Recordings', () => {
  it.each([
    [
      'reachable', reachable, 1,
      'Of the 6 Hops the Probe found, 1 was Silent and 2 were Internal. Hop 4 never answered, yet Hop 5 beyond it did, so the packets passed through Hop 4: it forwarded them without replying. Hops 1 and 2 have private addresses, used only inside one network, so Voyager hides them and shows only their round-trip times.',
    ],
    [
      'mostly-silent', mostlySilent, 1,
      'Of the 6 Hops the Probe found, 4 were Silent. Hop 1 never answered, yet Hop 3 beyond it did, so the packets passed through Hop 1: it forwarded them without replying.',
    ],
    [
      'not-reached', notReached, 1,
      'Of the 6 Hops the Probe found, 2 were Silent and 1 was Internal. Hop 3 left 33.3 % of the Probe\'s packets unanswered, yet Hop 4 beyond it answered, so the packets got through Hop 3: it only replied to fewer of them. The last 2 Hops never answered and no Hop after them did, so traceroute cannot tell whether the packets were dropped there or only went unanswered. Hop 1 has a private address, used only inside one network, so Voyager hides it and shows only its round-trip time.',
    ],
    [
      'origin-doubtful', originDoubtful, 1,
      'Of the 10 Hops the Probe found, 4 were Internal. Hops 1, 2, 3 and 4 have private addresses, used only inside one network, so Voyager hides them and shows only their round-trip times.',
    ],
  ])('%s gives a Silent hops Lesson with its own counts and losses', (_name, json, focusHop, text) => {
    const lesson = lessonOf(recorded(json), 'silent-hops');

    expect(lesson).toMatchObject({ status: 'ready', focusHop });
    expect(textOf(lesson)).toBe(text);
  });

  it('gives origin-doubtful a Networks Lesson once its Hops have networks', () => {
    // Hops 5–7 in one network, 8–10 in another, as a lookup might find them.
    const lesson = lessonOf(recorded(originDoubtful, (ip) => (ip.startsWith('141.') || ip.startsWith('104.') ? 13335 : 3257)), 'networks');

    expect(lesson).toMatchObject({ status: 'ready', focusHop: 8, networks: [{ hop: 5, name: 'AS3257' }, { hop: 8, name: 'AS13335' }] });
    expect(textOf(lesson)).toBe('The Route passed through 2 networks, handed from one to the next once: at Hop 8.');
  });
});

describe('which hop rows have an "Explain" link', () => {
  const ROUTE = [
    internal(1),
    responding(2, '213.239.229.1', { asn: 24940, organisation: 'Hetzner Online GmbH' }),
    silent(3),
    silent(4),
    responding(5, '62.115.123.12', { asn: 1299, organisation: null }),
    responding(6, DESTINATION, { asn: 1299, organisation: null }),
  ];
  const explanations = (snapshot: WalkthroughTrace) => [...hopExplanations(walkthrough(snapshot), snapshot.hops)];

  it('links the first row of each run of Silent or Internal rows to Silent hops, and rows where the ASN changes to Networks', () => {
    expect(explanations(trace({ hops: ROUTE }))).toEqual([
      [1, { lesson: 'silent-hops', label: 'Explain Internal Hops' }],
      [3, { lesson: 'silent-hops', label: 'Explain Silent Hops' }],
      [5, { lesson: 'networks', label: 'Explain the network change' }],
    ]);
  });

  it('names both kinds for a run that mixes Silent and Internal rows', () => {
    const hops = [internal(1), silent(2), responding(3, DESTINATION)];

    expect(explanations(trace({ hops }))).toEqual([[1, { lesson: 'silent-hops', label: 'Explain Silent and Internal Hops' }]]);
  });

  it('links no row to a Lesson still waiting', () => {
    expect(explanations(trace({ phase: 'tracing', hops: ROUTE }))).toEqual([
      [1, { lesson: 'silent-hops', label: 'Explain Internal Hops' }],
      [3, { lesson: 'silent-hops', label: 'Explain Silent Hops' }],
    ]);
  });

  it('links nothing without a Walkthrough', () => {
    expect(explanations(trace({ target: null, hops: ROUTE }))).toEqual([]);
  });
});
