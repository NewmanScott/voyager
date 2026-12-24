import type { GeoPoint, Hop, Origin } from '@voyager/contracts';
import { toGlobeRoute } from './globe-route';
import {
  advance,
  packetAt,
  packetPoint,
  replayCurrentHop,
  replayPacket,
  replaySegments,
  startClock,
  type ReplaySegment,
} from './replay';

/** A fraction or a time to within float rounding: the durations come from trigonometry. */
const near = (expected: number): number => expect.closeTo(expected) as number;

/** Where the Origin's probe is. */
const ASHBURN_POINT = { lat: 39.04, lng: -77.49 };

const ASHBURN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Ashburn, US (AS14618)',
  network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
  location: { city: 'Ashburn', country: 'US', point: ASHBURN_POINT, accuracyRadiusKm: 20 },
};

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** A Responding Hop Placed at `point`, whose fastest round trip took `minMs`. */
function placed(index: number, minMs: number, point = { lat: 38.9, lng: -77.04 }): RespondingHop {
  return {
    index,
    kind: 'responding',
    enriched: true,
    ip: `192.0.2.${index}`,
    hostname: null,
    rtt: { minMs, avgMs: minMs + 1, maxMs: minMs + 2, samples: 3 },
    lossPercent: 0,
    network: { asn: null, organisation: null },
    location: { city: null, country: 'US', point, accuracyRadiusKm: 20 },
    placement: { placed: true, source: 'geolite2' },
  };
}

const unplaced = (index: number, minMs: number): Hop => ({
  ...placed(index, minMs),
  placement: { placed: false, reason: 'no-location' },
});

/** The Replay's segments for these Hops, as the globe draws them from the Ashburn Origin. */
function segmentsOf(hops: Hop[], destinationIp = '203.0.113.9') {
  const route = toGlobeRoute({ phase: 'ready', origin: ASHBURN, destinationIp, hops, delegationPath: null, highlightedHop: null, selectedHop: null });
  return replaySegments(route);
}

describe('replaySegments: the drawn arcs, in Route order (FR-19)', () => {
  it('runs from the Origin through each Placed Hop to the Destination', () => {
    const hops = [placed(1, 2), unplaced(2, 5), placed(3, 12, { lat: 51.5, lng: -0.1 })];
    const segments = segmentsOf(hops, '192.0.2.3');

    expect(segments.map(({ id }) => id)).toEqual(['origin-hop-1', 'hop-1-destination']);
    expect(segments[1]).toMatchObject({ start: { lat: 38.9, lng: -77.04 }, end: { lat: 51.5, lng: -0.1 } });
  });

  it('has no segments with fewer than two drawn markers', () => {
    expect(segmentsOf([unplaced(1, 3)])).toEqual([]);
  });
});

/** A segment by hand, along the equator or a meridian, so its great-circle angle is plain. */
function leg(from: ReplaySegment['from'], to: ReplaySegment['to'], start: GeoPoint, end: GeoPoint): ReplaySegment {
  return { id: `${from}-${to}`, from, to, start, end };
}

describe('packetAt: one constant speed (FR-20)', () => {
  it('takes 6 s at 1× to go a quarter of the way round the globe, and half that for half as far (#109)', () => {
    const segments = [leg('origin', 1, { lat: 0, lng: 0 }, { lat: 0, lng: 90 }), leg(1, 2, { lat: 0, lng: 90 }, { lat: 0, lng: 135 })];

    expect(packetAt(segments, 3000)).toEqual({ kind: 'travelling', segment: 0, fraction: near(0.5) });
    expect(packetAt(segments, 6000 + 750)).toEqual({ kind: 'travelling', segment: 1, fraction: near(0.25) });
  });

  it('gives a short hop the 0.8 s floor, so the packet is still seen to move', () => {
    // 1° would take 67 ms.
    const segments = [leg('origin', 1, { lat: 0, lng: 0 }, { lat: 0, lng: 1 })];

    expect(packetAt(segments, 400)).toEqual({ kind: 'travelling', segment: 0, fraction: near(0.5) });
  });

  it('ignores the round-trip times: a slow Hop in the same place as the Origin takes the floor too', () => {
    const segments = segmentsOf([placed(1, 150, ASHBURN_POINT)]);

    expect(packetAt(segments, 400)).toEqual({ kind: 'travelling', segment: 0, fraction: near(0.5) });
  });

  it('has no packet without segments', () => {
    expect(packetAt([], 0)).toBeNull();
  });
});

describe('packetAt: looping (FR-21)', () => {
  // 3 s, then 3 s: the packet reaches the Destination at 6 s.
  const segments = () => [leg('origin', 1, { lat: 0, lng: 0 }, { lat: 0, lng: 45 }), leg(1, 2, { lat: 0, lng: 45 }, { lat: 0, lng: 90 })];

  it('pauses at the Destination for 1.5 s', () => {
    expect(packetAt(segments(), 6000)).toEqual({ kind: 'at-destination' });
    expect(packetAt(segments(), 6000 + 1499)).toEqual({ kind: 'at-destination' });
  });

  it('then starts again from the Origin', () => {
    expect(packetAt(segments(), 7500)).toEqual({ kind: 'travelling', segment: 0, fraction: 0 });
    expect(packetAt(segments(), 7500 + 7500 + 3750)).toEqual({ kind: 'travelling', segment: 1, fraction: near(0.25) });
  });
});

describe('the Replay clock (FR-22)', () => {
  // One 6 s segment.
  const segments = () => [leg('origin', 1, { lat: 0, lng: 0 }, { lat: 0, lng: 90 })];

  it('starts at the Origin, at 1×', () => {
    const clock = startClock({ playing: true });

    expect(clock).toEqual({ elapsedMs: 0, speed: 1, playing: true });
    expect(packetAt(segments(), clock.elapsedMs)).toEqual({ kind: 'travelling', segment: 0, fraction: 0 });
  });

  it('keeps the packet where it is when the speed changes partway through, then moves it faster', () => {
    const halfway = advance(startClock({ playing: true }), 3000);
    const faster = { ...halfway, speed: 2 } as const;

    expect(packetAt(segments(), advance(faster, 0).elapsedMs)).toEqual({ kind: 'travelling', segment: 0, fraction: near(0.5) });
    expect(packetAt(segments(), advance(faster, 750).elapsedMs)).toEqual({ kind: 'travelling', segment: 0, fraction: near(0.75) });
  });

  it('moves a quarter as far at 0.25×', () => {
    const clock = advance(startClock({ playing: true, speed: 0.25 }), 6000);

    expect(packetAt(segments(), clock.elapsedMs)).toEqual({ kind: 'travelling', segment: 0, fraction: near(0.25) });
  });

  it('stands still while paused, and carries on from there when resumed', () => {
    const paused = { ...advance(startClock({ playing: true }), 1500), playing: false };
    const later = advance(paused, 5000);

    expect(later.elapsedMs).toBe(1500);
    expect(packetAt(segments(), advance({ ...later, playing: true }, 1500).elapsedMs)).toEqual({
      kind: 'travelling',
      segment: 0,
      fraction: near(0.5),
    });
  });

  it('starts paused at the Origin when asked to', () => {
    expect(advance(startClock({ playing: false }), 1000)).toEqual({ elapsedMs: 0, speed: 1, playing: false });
  });
});

describe('packetPoint: the packet sits on the drawn arc', () => {
  // A quarter of the way round the equator.
  const QUARTER: ReplaySegment = {
    id: 'a-b',
    from: 'origin',
    to: 1,
    start: { lat: 0, lng: 0 },
    end: { lat: 0, lng: 90 },
  };

  it('is on the ground at either end', () => {
    expect(packetPoint(QUARTER, 0)).toEqual({ lat: 0, lng: 0, altitude: 0 });
    const end = packetPoint(QUARTER, 1);
    expect(end.lat).toBeCloseTo(0, 6);
    expect(end.lng).toBeCloseTo(90, 6);
    expect(end.altitude).toBeCloseTo(0, 6);
  });

  it('follows the raised arc halfway, at its peak', () => {
    // globe.gl raises an arc to half its angle (π/4) × 0.5, with Bézier control points 1.5 times as
    // high at a quarter and three quarters of the way: halfway, the curve is (1 + 3·1.589·cos 22.5°)
    // × 2 cos 45° / 8 = 1.2779 globe radii from the centre.
    const middle = packetPoint(QUARTER, 0.5);
    expect(middle.lat).toBeCloseTo(0, 6);
    expect(middle.lng).toBeCloseTo(45, 6);
    expect(middle.altitude).toBeCloseTo(0.2779, 3);
  });

  it('crosses the antimeridian the short way', () => {
    const point = packetPoint({ ...QUARTER, start: { lat: 10, lng: 170 }, end: { lat: 10, lng: -170 } }, 0.5);
    expect(Math.abs(point.lng)).toBeCloseTo(180, 4);
    expect(point.lat).toBeGreaterThan(10);
  });

  it('stays put on a segment that starts where it ends', () => {
    const point = packetPoint({ ...QUARTER, end: QUARTER.start }, 0.5);
    expect(point).toEqual({ lat: 0, lng: 0, altitude: 0 });
  });
});

describe('replayPacket: where the globe draws the packet', () => {
  // 6 s to (0, 0), then 6 s on to (0, 90), the Destination.
  const segments = () => [leg('origin', 1, { lat: 0, lng: -90 }, { lat: 0, lng: 0 }), leg(1, 2, { lat: 0, lng: 0 }, { lat: 0, lng: 90 })];

  it('is on the arc it is travelling', () => {
    // Halfway along the second segment: 6 s + 3 s in.
    const point = replayPacket(segments(), 9000);
    expect(point?.lat).toBeCloseTo(0, 6);
    expect(point?.lng).toBeCloseTo(45, 6);
    expect(point?.altitude).toBeCloseTo(0.2779, 3);
  });

  it('waits on the ground at the Destination', () => {
    const point = replayPacket(segments(), 12000 + 700);
    expect(point?.lng).toBeCloseTo(90, 6);
    expect(point?.altitude).toBeCloseTo(0, 6);
  });

  it('is not drawn without a Replay', () => {
    expect(replayPacket([], 0)).toBeNull();
  });
});

describe('replayCurrentHop: the Hop the packet is at, for the Hop strip (#71)', () => {
  // Hop 1 is where the Origin is: 0.8 s. Hop 3 is a quarter of the way round, due south: 6 s on,
  // over unplaced Hop 2. Then 1.5 s at Hop 3, the Destination. The times stay 20 ms clear of each
  // change, as the angle is rounded.
  const south = { lat: ASHBURN_POINT.lat - 90, lng: ASHBURN_POINT.lng };
  const segments = () => segmentsOf([placed(1, 10, ASHBURN_POINT), unplaced(2, 20), placed(3, 30, south)], '192.0.2.3');

  it('is the Origin until the packet reaches the first marker', () => {
    expect(replayCurrentHop(segments(), 0)).toBe('origin');
    expect(replayCurrentHop(segments(), 799)).toBe('origin');
  });

  it('is the last marker the packet reached, never a Hop it passes over unplaced', () => {
    expect(replayCurrentHop(segments(), 800)).toBe(1);
    expect(replayCurrentHop(segments(), 6780)).toBe(1);
  });

  it('is the Destination while the packet waits there, then the Origin again', () => {
    expect(replayCurrentHop(segments(), 6820)).toBe(3);
    expect(replayCurrentHop(segments(), 8280)).toBe(3);
    expect(replayCurrentHop(segments(), 8320)).toBe('origin');
  });

  it('is nothing without a Replay', () => {
    expect(replayCurrentHop([], 0)).toBeNull();
  });
});
