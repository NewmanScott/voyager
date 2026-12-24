import type { Hop } from '@voyager/contracts';
import { waterfallRows } from './waterfall';

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** A Responding Hop Placed in Ashburn, whose round trips averaged `avgMs`. */
function responding(index: number, avgMs: number, overrides: Partial<RespondingHop> = {}): RespondingHop {
  return {
    index,
    kind: 'responding',
    enriched: true,
    ip: `192.0.2.${index}`,
    hostname: null,
    rtt: { minMs: avgMs - 1, avgMs, maxMs: avgMs + 1, samples: 3 },
    lossPercent: 0,
    network: { asn: null, organisation: null },
    location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
    placement: { placed: true, source: 'geolite2' },
    ...overrides,
  };
}

describe('waterfallRows: where the time went, Hop by Hop (#107)', () => {
  it('draws every bar to the largest average RTT, the time before a Hop grey and the part it adds marked', () => {
    const rows = waterfallRows([responding(1, 10), responding(2, 30), responding(3, 40)]);

    expect(rows.map(({ rtt, added, bar }) => ({ rtt, added, bar }))).toEqual([
      { rtt: '10 ms', added: '+10 ms', bar: { end: 0.25, addedFrom: 0 } },
      { rtt: '30 ms', added: '+20 ms', bar: { end: 0.75, addedFrom: 0.25 } },
      { rtt: '40 ms', added: '+10 ms', bar: { end: 1, addedFrom: 0.75 } },
    ]);
  });

  it('keeps the time so far when a Hop answered faster than one before: grey to the total, nothing added (#109)', () => {
    const [, faster] = waterfallRows([responding(1, 40), responding(2, 30)]);

    expect(faster).toMatchObject({ rtt: '30 ms', added: '+0 ms', bar: { end: 1, addedFrom: 1 } });
  });

  it('measures what a Hop adds over the longest round trip so far, not over a faster Hop just before it (#109)', () => {
    const rows = waterfallRows([responding(1, 40), responding(2, 30), responding(3, 50)]);

    expect(rows[2]).toMatchObject({ rtt: '50 ms', added: '+10 ms', bar: { end: 1, addedFrom: 0.8 } });
  });

  it('says what was added to a tenth of a millisecond, as the RTTs are', () => {
    const [, second] = waterfallRows([responding(1, 2.1), responding(2, 12.3)]);

    expect(second?.added).toBe('+10.2 ms');
  });

  it('gives a Silent Hop no bar, and measures the next Hop over the last one with an RTT', () => {
    const rows = waterfallRows([
      responding(1, 10),
      { index: 2, kind: 'silent', enriched: false, lossPercent: 100 },
      responding(3, 40),
    ]);

    expect(rows[1]).toMatchObject({ rtt: null, added: null, bar: null });
    expect(rows[2]).toMatchObject({ added: '+30 ms', bar: { end: 1, addedFrom: 0.25 } });
  });

  it('draws no bars before any Hop has an RTT', () => {
    const rows = waterfallRows([
      { index: 1, kind: 'internal', enriched: false, rtt: null },
      { index: 2, kind: 'silent', enriched: false, lossPercent: 100 },
    ]);

    expect(rows.map(({ bar }) => bar)).toEqual([null, null]);
  });

  it('says what each Hop is: where it is, or why it is not on the globe', () => {
    const unplaced = (index: number, reason: 'country-only' | 'anycast'): Hop =>
      responding(index, 20, {
        location: { city: null, country: 'SE', point: null, accuracyRadiusKm: null },
        placement: { placed: false, reason },
      });
    const rows = waterfallRows([
      { index: 1, kind: 'internal', enriched: false, rtt: { minMs: 1, avgMs: 2, maxMs: 3, samples: 3 } },
      { index: 2, kind: 'silent', enriched: false, lossPercent: 100 },
      responding(3, 10),
      unplaced(4, 'country-only'),
      unplaced(5, 'anycast'),
      responding(6, 30, { enriched: false }),
    ]);

    expect(rows.map(({ what }) => what)).toEqual([
      'Internal hop',
      'No response',
      'Ashburn, US',
      'Not placed: country only',
      'Anycast',
      'Not located yet',
    ]);
  });
});
