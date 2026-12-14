import type { Destination, Hop, TraceSummary } from '@voyager/contracts';
import { destinationLocationText, destinationNetworkText, hopCountText, toHopRow, totalRttText } from './route-text';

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
      network: '—',
      location: 'Not located yet',
      unplacedReason: null,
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
      network: '—',
      location: '—',
      unplacedReason: null,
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
      network: '—',
      location: '—',
      unplacedReason: null,
      rtt: '2.1 ms',
      loss: '—',
    });
    expect(toHopRow({ index: 1, kind: 'internal', enriched: false, rtt: null }).rtt).toBe('—');
  });
});

describe('toHopRow: an enriched Responding Hop (FR-12, FR-13, FR-18)', () => {
  function enriched(overrides: Partial<Extract<Hop, { kind: 'responding' }>>): Hop {
    return {
      index: 4,
      kind: 'responding',
      enriched: true,
      ip: '89.160.20.128',
      hostname: null,
      rtt: RTT,
      lossPercent: 0,
      network: { asn: 29518, organisation: 'Bredband2 AB' },
      location: { city: 'Linköping', country: 'SE', point: { lat: 58.4, lng: 15.6 }, accuracyRadiusKm: 76 },
      placement: { placed: true },
      ...overrides,
    };
  }

  it('shows the ASN and network owner', () => {
    expect(toHopRow(enriched({})).network).toBe('AS29518 Bredband2 AB');
    expect(toHopRow(enriched({ network: { asn: 209, organisation: null } })).network).toBe('AS209');
    expect(toHopRow(enriched({ network: { asn: null, organisation: null } })).network).toBe('—');
  });

  it("shows a Placed Hop's city and country, labelled approximate", () => {
    expect(toHopRow(enriched({}))).toMatchObject({ location: 'Linköping, SE (approximate)', unplacedReason: null });
  });

  it('marks a Hop with no location as not placed', () => {
    const hop = enriched({
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      placement: { placed: false, reason: 'no-location' },
    });
    expect(toHopRow(hop)).toMatchObject({ location: '—', unplacedReason: 'Not placed: no location' });
  });

  it('shows the country of a country-only Hop, marked as not placed', () => {
    const hop = enriched({
      location: { city: null, country: 'BT', point: null, accuracyRadiusKm: null },
      placement: { placed: false, reason: 'country-only' },
    });
    expect(toHopRow(hop)).toMatchObject({ location: 'BT (approximate)', unplacedReason: 'Not placed: country only' });
  });

  it('shows the location of an implausible Hop, marked as not placed', () => {
    const hop = enriched({ placement: { placed: false, reason: 'implausible' } });
    expect(toHopRow(hop)).toMatchObject({
      location: 'Linköping, SE (approximate)',
      unplacedReason: 'Not placed: implausible location for its round-trip time',
    });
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

describe('destinationNetworkText and destinationLocationText (FR-10)', () => {
  const LONDON: Destination = {
    ip: '81.2.69.142',
    network: { asn: 20712, organisation: 'Andrews & Arnold Ltd' },
    location: { city: 'London', country: 'GB', point: { lat: 51.5142, lng: -0.0931 }, accuracyRadiusKm: 10 },
  };
  const UNKNOWN: Destination = {
    ip: '1.1.1.1',
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
  };

  it('gives the Destination\'s ASN and network owner', () => {
    expect(destinationNetworkText(LONDON)).toBe('Destination network: AS20712 Andrews & Arnold Ltd');
  });

  it('gives the Destination\'s city and country, labelled approximate', () => {
    expect(destinationLocationText(LONDON)).toBe('Destination location: London, GB (approximate)');
  });

  it('gives a dash for a Destination GeoLite2 knows nothing about', () => {
    expect(destinationNetworkText(UNKNOWN)).toBe('Destination network: —');
    expect(destinationLocationText(UNKNOWN)).toBe('Destination location: —');
  });
});
