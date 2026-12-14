import type { Hop, TraceSummary } from '@voyager/contracts';
import { hopCountText, toHopRow, totalRttText } from './route-text';

const RTT = { minMs: 1.9, avgMs: 2.1, maxMs: 2.4, samples: 3 };

describe('toHopRow (FR-12)', () => {
  it('shows a Responding Hop with its IP, hostname, average RTT and loss', () => {
    const hop: Hop = {
      index: 2,
      kind: 'responding',
      enriched: false,
      ip: '52.93.28.155',
      hostname: 'edge.example.net',
      rtt: RTT,
      lossPercent: 33.3,
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      placement: { placed: false, reason: 'pending' },
    };

    expect(toHopRow(hop)).toEqual({
      index: 2,
      kind: 'responding',
      address: '52.93.28.155',
      hostname: 'edge.example.net',
      rtt: '2.1 ms',
      loss: '33.3 %',
    });
  });

  it('shows a dash for a Responding Hop with no hostname or loss', () => {
    const hop: Hop = {
      index: 2,
      kind: 'responding',
      enriched: false,
      ip: '52.93.28.155',
      hostname: null,
      rtt: RTT,
      lossPercent: null,
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      placement: { placed: false, reason: 'pending' },
    };

    expect(toHopRow(hop)).toMatchObject({ hostname: '—', loss: '—' });
  });

  it('shows a Silent Hop as "No response", with only its loss', () => {
    expect(toHopRow({ index: 3, kind: 'silent', enriched: false, lossPercent: 100 })).toEqual({
      index: 3,
      kind: 'silent',
      address: 'No response',
      hostname: '—',
      rtt: '—',
      loss: '100 %',
    });
  });

  it('shows an Internal Hop as "Internal hop", with only its latency', () => {
    expect(toHopRow({ index: 1, kind: 'internal', enriched: false, rtt: RTT })).toEqual({
      index: 1,
      kind: 'internal',
      address: 'Internal hop',
      hostname: '—',
      rtt: '2.1 ms',
      loss: '—',
    });
    expect(toHopRow({ index: 1, kind: 'internal', enriched: false, rtt: null }).rtt).toBe('—');
  });
});

function summary(overrides: Partial<TraceSummary> = {}): TraceSummary {
  return {
    hopCount: { total: 4, responding: 2, silent: 1, internal: 1, placed: 0 },
    destinationReached: true,
    totalRttMs: 3.6,
    ...overrides,
  };
}

describe('hopCountText (FR-10)', () => {
  it('counts the Hops of each kind', () => {
    expect(hopCountText(summary())).toBe('4 Hops: 2 responding, 1 silent, 1 internal');
  });

  it('says "Hop" for a single Hop', () => {
    const hopCount = { total: 1, responding: 1, silent: 0, internal: 0, placed: 0 };
    expect(hopCountText(summary({ hopCount }))).toBe('1 Hop: 1 responding, 0 silent, 0 internal');
  });
});

describe('totalRttText (FR-10)', () => {
  it('gives the total RTT to the Destination when it answered', () => {
    expect(totalRttText(summary())).toBe('Total RTT to destination: 3.6 ms');
  });

  it('gives the RTT at the last Responding Hop when the Destination did not answer', () => {
    expect(totalRttText(summary({ destinationReached: false }))).toBe('Total RTT at the last responding Hop: 3.6 ms');
  });

  it('gives nothing when no Hop responded', () => {
    expect(totalRttText(summary({ totalRttMs: null }))).toBeNull();
  });
});
