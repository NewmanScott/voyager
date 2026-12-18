import { type GeoPoint, type Hop, type Origin, type Placement, TraceRecording } from '@voyager/contracts';
import originDoubtful from '../../../../../packages/contracts/fixtures/recordings/origin-doubtful.json';
import type { WalkthroughTrace } from './lesson';
import { roundTripsView } from './round-trips';
import { lessonHop, walkthrough } from './walkthrough';

/** Known points, for great-circle distances with published values. */
const FRANKFURT: GeoPoint = { lat: 50.11, lng: 8.68 };
const SYDNEY: GeoPoint = { lat: -33.87, lng: 151.21 };
const LONDON: GeoPoint = { lat: 51.5074, lng: -0.1278 };
const NEW_YORK: GeoPoint = { lat: 40.7128, lng: -74.006 };
const AMSTERDAM: GeoPoint = { lat: 52.37, lng: 4.9 };

const ORIGIN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Frankfurt, DE (AS24940)',
  network: { asn: 24940, organisation: 'Hetzner Online GmbH' },
  location: { city: 'Frankfurt', country: 'DE', point: FRANKFURT, accuracyRadiusKm: 20 },
};

const rtt = (minMs: number, avgMs: number, maxMs: number) => ({ minMs, avgMs, maxMs, samples: 3 });

interface Located {
  city: string;
  country: string;
  point: GeoPoint | null;
  placement: Placement;
}
const PLACED = { placed: true, source: 'geolite2' } as const;
const IMPLAUSIBLE = { placed: false, reason: 'implausible' } as const;

function responding(index: number, ip: string, times: ReturnType<typeof rtt>, at: Located | null = null): Hop {
  return {
    index, kind: 'responding', enriched: true, ip, hostname: null, rtt: times, lossPercent: 0,
    network: { asn: null, organisation: null },
    location: at === null
      ? { city: null, country: null, point: null, accuracyRadiusKm: null }
      : { city: at.city, country: at.country, point: at.point, accuracyRadiusKm: 20 },
    placement: at === null ? { placed: false, reason: 'no-location' } : at.placement,
  };
}

const DESTINATION_IP = '203.0.113.10';

/** A finished Trace from Frankfurt: Amsterdam, then New York, then the Destination in Sydney. */
const ROUTE: Hop[] = [
  { index: 1, kind: 'internal', enriched: true, rtt: rtt(0.4, 0.5, 0.7) },
  responding(2, '198.51.100.2', rtt(7.8, 8.1, 9), { city: 'Amsterdam', country: 'NL', point: AMSTERDAM, placement: PLACED }),
  { index: 3, kind: 'silent', enriched: true, lossPercent: 100 },
  responding(4, '198.51.100.4', rtt(80, 81.2, 84), { city: 'New York', country: 'US', point: NEW_YORK, placement: PLACED }),
  responding(5, DESTINATION_IP, rtt(290.4, 291, 293.5), { city: 'Sydney', country: 'AU', point: SYDNEY, placement: PLACED }),
];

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

const roundTripsOf = (snapshot: WalkthroughTrace) => walkthrough(snapshot).find((lesson) => lesson.id === 'round-trips');
function readyRoundTrips(snapshot: WalkthroughTrace) {
  const lesson = roundTripsOf(snapshot);
  if (lesson?.status !== 'ready' || lesson.id !== 'round-trips') throw new Error('no ready Round trips Lesson');
  return lesson;
}
const textOf = (snapshot: WalkthroughTrace) => readyRoundTrips(snapshot).whatHappened.join(' ');

describe('when the Round trips Lesson is ready', () => {
  it.each(['submitting', 'resolving', 'tracing', 'enriching'] as const)('waits for locations while %s', (phase) => {
    expect(roundTripsOf(trace({ phase }))).toEqual({
      id: 'round-trips',
      title: 'Round trips',
      heading: 'How far a round trip can go',
      status: 'waiting',
      reason: 'waiting for locations',
    });
  });

  it('comes after the Path Lesson, ready once the Trace is ready, measured by the Probe', () => {
    const lessons = walkthrough(trace());

    expect(lessons.map(({ id }) => id)).toEqual(['url', 'path', 'round-trips', 'silent-hops', 'limits']);
    expect(readyRoundTrips(trace()).byline).toBe('Measured by the Probe: Globalping probe, Frankfurt, DE (AS24940)');
  });

  it('is left out of a ready Trace with no Responding Hop, and of a failed one', () => {
    const silent: Hop[] = [{ index: 1, kind: 'silent', enriched: true, lossPercent: 100 }];

    expect(roundTripsOf(trace({ hops: silent }))).toBeUndefined();
    expect(roundTripsOf(trace({ phase: 'failed' }))).toBeUndefined();
  });
});

describe('the round-trip times it explains', () => {
  it("gives the Destination Hop's fastest, average and slowest round trip when it answered", () => {
    expect(textOf(trace())).toContain(
      'Hop 5, the Destination, answered the Probe 3 times: 290.4 ms at its fastest, 291 ms on average and 293.5 ms at its slowest.',
    );
  });

  it('gives the last Hop that answered when the Destination did not', () => {
    expect(textOf(trace({ hops: ROUTE.slice(0, 4) }))).toContain(
      'Hop 4, the last to answer, answered the Probe 3 times: 80 ms at its fastest, 81.2 ms on average and 84 ms at its slowest.',
    );
  });

  it('explains min, avg and max and the speed of light in fibre', () => {
    const howItWorks = readyRoundTrips(trace()).howItWorks.join(' ');

    expect(howItWorks).toContain('200 km');
    expect(howItWorks).toMatch(/fastest/);
  });
});

describe('the sum for the farthest Placed Hop', () => {
  it('does the sum for the Placed Hop farthest from the Origin, Frankfurt to Sydney, and focuses it', () => {
    const lesson = readyRoundTrips(trace());

    expect(lesson.focusHop).toBe(5);
    expect(lesson.sum).toEqual({ hop: 5, place: 'Sydney, Australia', distanceKm: 16_500, minimumMs: 165, measuredMs: 290.4 });
    expect(lesson.whatHappened.join(' ')).toContain(
      'The sum above is for Hop 5, the Placed Hop farthest from the Origin in Frankfurt, Germany. Light in fibre covers about 200 km per ms, so no round trip there and back can be shorter than its distance allows.',
    );
    expect(lessonHop(lesson)).toBe(5);
  });

  it('leaves the numbers the sum lays out to the figure, not the text', () => {
    const text = readyRoundTrips(trace()).whatHappened.join(' ');

    expect(text).not.toContain('16,500');
    expect(text).not.toContain('165 ms');
  });

  it('measures London to New York as about 5,600 km, at least 56 ms there and back', () => {
    const london: Origin = { ...ORIGIN, location: { city: 'London', country: 'GB', point: LONDON, accuracyRadiusKm: 20 } };
    const newYork = responding(3, DESTINATION_IP, rtt(70.2, 71, 73), { city: 'New York', country: 'US', point: NEW_YORK, placement: PLACED });

    expect(readyRoundTrips(trace({ origin: london, hops: [newYork] })).sum).toEqual({
      hop: 3, place: 'New York, United States', distanceKm: 5_600, minimumMs: 56, measuredMs: 70.2,
    });
  });

  it('rounds a short distance to 10 km and a short round trip to a tenth of a ms', () => {
    // Frankfurt to Amsterdam is about 360 km: at least 3.6 ms there and back.
    const amsterdam = ROUTE[1];
    if (amsterdam === undefined) throw new Error('no Hop 2');

    expect(readyRoundTrips(trace({ hops: [amsterdam] })).sum).toMatchObject({ distanceKm: 360, minimumMs: 3.6 });
  });

  it('drops the sum, keeping the explanation, when the Origin has no point', () => {
    const nowhere: Origin = { ...ORIGIN, location: { ...ORIGIN.location, point: null } };
    const lesson = readyRoundTrips(trace({ origin: nowhere }));

    expect(lesson).toMatchObject({ sum: null, focusHop: null });
    expect(lesson.whatHappened.join(' ')).toContain('Hop 5, the Destination, answered the Probe 3 times');
    expect(lesson.whatHappened.join(' ')).not.toContain('The sum above');
  });

  it('drops the sum, keeping the explanation, when no Hop is placed', () => {
    const unplaced = [responding(1, DESTINATION_IP, rtt(9, 10, 11))];
    const lesson = readyRoundTrips(trace({ hops: unplaced }));

    expect(lesson).toMatchObject({ sum: null, focusHop: null });
    expect(lesson.whatHappened.join(' ')).toContain('Hop 1, the Destination, answered the Probe 3 times');
  });
});

describe('the Implausible Location counter-example', () => {
  /** Hop 2 claims Sydney but answered in 8 ms: impossible from Frankfurt. */
  const claimsSydney = responding(2, '198.51.100.2', rtt(8, 8.4, 9), { city: 'Sydney', country: 'AU', point: SYDNEY, placement: IMPLAUSIBLE });

  it('shows a Hop rejected as an Implausible Location, with the sum that rules it out', () => {
    const lesson = readyRoundTrips(trace({ hops: [claimsSydney, ...ROUTE.slice(3)] }));

    expect(lesson.counterExample).toEqual({ hop: 2, place: 'Sydney, Australia', distanceKm: 16_500, minimumMs: 165, measuredMs: 8 });
    expect(lesson.whatHappened.join(' ')).toContain(
      'A database placed Hop 2 in Sydney, Australia, but Hop 2 answered faster than light could get there and back, as its sum shows. That is physically impossible, so the location is wrong and Hop 2 is not drawn on the globe.',
    );
    expect(lesson.focusHop).toBe(5);
  });

  it('has none when no Hop was rejected as implausible', () => {
    const lesson = readyRoundTrips(trace());

    expect(lesson.counterExample).toBeNull();
    expect(lesson.whatHappened.join(' ')).not.toContain('physically impossible');
  });

  it.each([
    ['country-only', { placed: false, reason: 'country-only' } as const],
    ['no-location', { placed: false, reason: 'no-location' } as const],
    ['anycast', { placed: false, reason: 'anycast' } as const],
  ])('has none for a Hop left off the globe as %s', (_reason, placement) => {
    const hop = responding(2, '198.51.100.2', rtt(8, 8.4, 9), { city: 'Sydney', country: 'AU', point: SYDNEY, placement });

    expect(readyRoundTrips(trace({ hops: [hop] })).counterExample).toBeNull();
  });

  it('has none for an Implausible Location known only to a country, with no point to measure from', () => {
    const hop = responding(2, '198.51.100.2', rtt(8, 8.4, 9), { city: 'Sydney', country: 'AU', point: null, placement: IMPLAUSIBLE });

    expect(readyRoundTrips(trace({ hops: [hop] })).counterExample).toBeNull();
  });

  // On the equator, 9° of longitude is about 1,000.8 km: at least 10.01 ms there and back.
  const atEquator: Origin = { ...ORIGIN, location: { city: null, country: null, point: { lat: 0, lng: 0 }, accuracyRadiusKm: 20 } };
  const nineDegreesEast = (minMs: number) =>
    responding(2, '198.51.100.2', rtt(minMs, minMs + 1, minMs + 2), { city: 'Libreville', country: 'GA', point: { lat: 0, lng: 9 }, placement: IMPLAUSIBLE });

  it('uses a Hop whose fastest round trip is just under what its distance from the Origin allows', () => {
    expect(readyRoundTrips(trace({ origin: atEquator, hops: [nineDegreesEast(9.9)] })).counterExample).toMatchObject({ hop: 2, minimumMs: 10 });
  });

  it('leaves out a Hop that the Origin\'s own point does not rule out, judged implausible from a Reference Hop instead', () => {
    expect(readyRoundTrips(trace({ origin: atEquator, hops: [nineDegreesEast(10.1)] })).counterExample).toBeNull();
  });

  it('has none without an Origin point', () => {
    const nowhere: Origin = { ...ORIGIN, location: { ...ORIGIN.location, point: null } };

    expect(readyRoundTrips(trace({ origin: nowhere, hops: [claimsSydney] })).counterExample).toBeNull();
  });
});

describe('an Origin whose stated location is doubted', () => {
  const DOUBTFUL = { code: 'ORIGIN_LOCATION_DOUBTFUL' as const, message: 'The Probe may not be where it says.', at: '2026-12-14T10:00:00.000Z' };
  const BUFFALO: GeoPoint = { lat: 42.89, lng: -78.88 };
  const CHICAGO: GeoPoint = { lat: 41.88, lng: -87.63 };

  /** The origin-doubtful Recording, played to `ready`, with Hop 5 placed in Buffalo and Hops 6 to 9 in Chicago. */
  function doubtful(): WalkthroughTrace {
    const recording = TraceRecording.parse(originDoubtful);
    const hops = recording.hops.map((hop): Hop => {
      if (hop.kind === 'silent') return { ...hop, enriched: true };
      if (hop.index <= 4) return { index: hop.index, kind: 'internal', enriched: true, rtt: hop.rtt };
      const at = hop.index === 5 ? { city: 'Buffalo', point: BUFFALO } : hop.index < 10 ? { city: 'Chicago', point: CHICAGO } : null;
      return responding(hop.index, hop.ip, hop.rtt, at === null ? null : { ...at, country: 'US', placement: PLACED });
    });
    return trace({ origin: recording.origin, destination: { ip: recording.destinationIp, foundBy: 'dns' }, hops, warnings: [DOUBTFUL] });
  }

  it("leaves out the sum and the counter-example, as distances from the Probe's stated location can't be checked", () => {
    const lesson = readyRoundTrips(doubtful());

    expect(lesson).toMatchObject({ sum: null, counterExample: null, focusHop: null });
    expect(lesson.whatHappened.join(' ')).toContain(
      "The Probe's stated location, Los Angeles, United States, is doubted: its round trips are too fast for it (see the Warning). So distances from it can't be checked, and no sum is done here.",
    );
    expect(lesson.whatHappened.join(' ')).not.toContain('at least');
  });

  it('still gives the Destination\'s own round trips', () => {
    expect(readyRoundTrips(doubtful()).whatHappened.join(' ')).toContain('Hop 10, the Destination, answered the Probe 3 times: 12.125 ms at its fastest');
  });

  it('does the sum from the same Recording when no Warning doubts its Origin', () => {
    expect(readyRoundTrips({ ...doubtful(), warnings: [] }).sum).toMatchObject({ hop: 5, place: 'Buffalo, United States' });
  });
});

describe('who measured the round trips', () => {
  it('names the Voyager server, not the Probe, when it traced the Route itself', () => {
    const server: Origin = { ...ORIGIN, kind: 'server', label: 'Voyager API (local)' };
    const lesson = readyRoundTrips(trace({ origin: server }));

    expect(lesson.byline).toBe('Measured by the Voyager server: Voyager API (local)');
    expect(lesson.measurer).toBe('the Voyager server');
    expect(lesson.whatHappened.join(' ')).toContain('Hop 5, the Destination, answered the Voyager server 3 times');
    expect(lesson.whatHappened.join(' ')).not.toContain('Probe');
  });

  it('names the Probe otherwise', () => {
    expect(readyRoundTrips(trace()).measurer).toBe('the Probe');
  });
});

describe('laying out the sums', () => {
  it('draws the example and then the counter-example, each round trip as a share of the longer one', () => {
    const claimsSydney = responding(2, '198.51.100.2', rtt(8, 8.4, 9), { city: 'Sydney', country: 'AU', point: SYDNEY, placement: IMPLAUSIBLE });
    const view = roundTripsView(readyRoundTrips(trace({ hops: [claimsSydney, ...ROUTE.slice(3)] })));

    expect(view.measurer).toBe('the Probe');
    expect(view.sums).toEqual([
      expect.objectContaining({ hop: 5, title: 'Hop 5 in Sydney, Australia', distance: '16,500', impossible: false, measuredShare: 100 }),
      expect.objectContaining({ hop: 2, title: 'Hop 2, placed in Sydney, Australia by a database', impossible: true, minimumShare: 100 }),
    ]);
    // 165 ms of 290.4 ms; 8 ms of 165 ms.
    expect(view.sums[0]?.minimumShare).toBeCloseTo(56.8, 1);
    expect(view.sums[1]?.measuredShare).toBeCloseTo(4.85, 1);
  });

  it('draws nothing without a sum', () => {
    const nowhere: Origin = { ...ORIGIN, location: { ...ORIGIN.location, point: null } };

    expect(roundTripsView(readyRoundTrips(trace({ origin: nowhere }))).sums).toEqual([]);
  });
});
