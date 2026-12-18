import type { Destination, Hop, Origin, Placement, TraceSummary, Warning } from '@voyager/contracts';
import {
  destinationLocationText,
  destinationNetworkText,
  hopCountText,
  hopDetails,
  originDetails,
  originStatementText,
  selectionDetails,
  toHopRow,
  totalRttText,
} from './route-text';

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
      locationSource: null,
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
      locationSource: null,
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
      locationSource: null,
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
      placement: { placed: true, source: 'geolite2' },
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

  it('says where a Placed Hop\'s location came from (#41)', () => {
    expect(toHopRow(enriched({})).locationSource).toBe('Location: GeoLite2');
    expect(toHopRow(enriched({ placement: { placed: true, source: 'ipmap' } })).locationSource).toBe('Location: RIPE IPmap');
    expect(toHopRow(enriched({ placement: { placed: true, source: 'hostname' } })).locationSource).toBe('Location: hostname');
    expect(toHopRow(enriched({ placement: { placed: false, reason: 'implausible' } })).locationSource).toBeNull();
  });

  it('shows an anycast Hop as served from many locations, marked as not placed (#41)', () => {
    expect(toHopRow(enriched({ placement: { placed: false, reason: 'anycast' } }))).toMatchObject({
      location: 'Anycast: served from many locations',
      unplacedReason: 'Not placed: anycast',
      locationSource: null,
    });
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
    anycast: false,
  };
  const UNKNOWN: Destination = {
    ip: '1.1.1.1',
    network: { asn: null, organisation: null },
    location: { city: null, country: null, point: null, accuracyRadiusKm: null },
    anycast: false,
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

  it('labels an anycast Destination as served from many locations, with no city (#41)', () => {
    expect(destinationLocationText({ ...LONDON, anycast: true })).toBe('Destination location: Anycast: served from many locations');
  });
});

describe('hopDetails: the popup of a Hop (FR-17)', () => {
  const placed: Extract<Hop, { kind: 'responding' }> = {
    index: 4,
    kind: 'responding',
    enriched: true,
    ip: '89.160.20.128',
    hostname: 'edge.example.net',
    rtt: RTT,
    lossPercent: 0,
    network: { asn: 29518, organisation: 'Bredband2 AB' },
    location: { city: 'Linköping', country: 'SE', point: { lat: 58.4, lng: 15.6 }, accuracyRadiusKm: 76 },
    placement: { placed: true, source: 'geolite2' },
  };

  it('shows a Placed Hop with the fields of its row, its RTT min/avg/max and no reason', () => {
    expect(hopDetails(placed, null)).toEqual({
      name: 'Hop 4',
      title: 'Hop 4',
      fields: [
        { label: 'Address', value: '89.160.20.128' },
        { label: 'Hostname', value: 'edge.example.net' },
        { label: 'Network', value: 'AS29518 Bredband2 AB' },
        { label: 'Location', value: 'Linköping, SE (approximate)' },
        { label: 'RTT min / avg / max', value: '1.9 / 2.1 / 2.4 ms' },
        { label: 'Loss', value: '0 %' },
      ],
      source: 'Location: GeoLite2',
      reason: null,
    });
  });

  it('says where a Placed Hop\'s location came from (#41)', () => {
    expect(hopDetails({ ...placed, placement: { placed: true, source: 'ipmap' } }, null).source).toBe('Location: RIPE IPmap');
    expect(hopDetails({ ...placed, placement: { placed: true, source: 'hostname' } }, null).source).toBe('Location: hostname');
    expect(hopDetails({ ...placed, placement: { placed: false, reason: 'anycast' } }, null)).toMatchObject({
      source: null,
      reason: 'Not placed: anycast',
    });
  });

  it('says why an Unplaced Hop is not on the globe, for each reason (FR-13)', () => {
    const unplaced = (placement: Placement) => hopDetails({ ...placed, placement }, null).reason;
    expect(unplaced({ placed: false, reason: 'no-location' })).toBe('Not placed: no location');
    expect(unplaced({ placed: false, reason: 'country-only' })).toBe('Not placed: country only');
    expect(unplaced({ placed: false, reason: 'implausible' })).toBe(
      'Not placed: implausible location for its round-trip time',
    );
  });

  it('shows a Silent Hop as "No response", with no RTT, and says it did not answer', () => {
    expect(hopDetails({ index: 3, kind: 'silent', enriched: false, lossPercent: 100 }, null)).toEqual({
      name: 'Hop 3',
      title: 'Hop 3',
      fields: [
        { label: 'Address', value: 'No response' },
        { label: 'Hostname', value: '—' },
        { label: 'Network', value: '—' },
        { label: 'Location', value: '—' },
        { label: 'RTT min / avg / max', value: '—' },
        { label: 'Loss', value: '100 %' },
      ],
      source: null,
      reason: 'Silent: did not answer',
    });
  });

  it('shows an Internal Hop as "Internal hop", with only its latency, and says why it has no location', () => {
    const details = hopDetails({ index: 1, kind: 'internal', enriched: false, rtt: RTT }, null);
    expect(details.fields).toContainEqual({ label: 'Address', value: 'Internal hop' });
    expect(details.fields).toContainEqual({ label: 'RTT min / avg / max', value: '1.9 / 2.1 / 2.4 ms' });
    expect(details.reason).toBe('Internal: a private or reserved address, so it has no location');
  });

  it('titles the Hop that is the Destination as the Destination, keeping its name', () => {
    expect(hopDetails(placed, '89.160.20.128')).toMatchObject({ name: 'Hop 4', title: 'Destination (Hop 4)' });
  });
});

describe('originDetails: the popup of the Origin (FR-17)', () => {
  it('shows the Probe, its network and its approximate location', () => {
    const origin: Origin = {
      kind: 'probe',
      label: 'Globalping probe, Ashburn, US (AS14618)',
      network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
      location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
    };
    expect(originDetails(origin)).toEqual({
      name: 'Origin',
      title: 'Origin',
      fields: [
        { label: 'Probe', value: 'Globalping probe, Ashburn, US (AS14618)' },
        { label: 'Network', value: 'AS14618 Amazon.com, Inc.' },
        { label: 'Location', value: 'Ashburn, US (approximate)' },
      ],
      source: null,
      reason: null,
    });
  });
});

describe('originStatementText: where the Trace was measured from, and why (#86)', () => {
  const probeIn = (country: string | null, label = 'Globalping probe, Frankfurt, DE (AS3320)'): Origin => ({
    kind: 'probe',
    label,
    network: { asn: 3320, organisation: 'Deutsche Telekom AG' },
    location: { city: 'Frankfurt', country, point: { lat: 50.11, lng: 8.68 }, accuracyRadiusKm: 20 },
  });
  const fallback: Warning = {
    code: 'PROBE_LOCATION_FALLBACK',
    message: "No Probe was found in the Viewer's country, so the Route was measured from the default location (North America).",
    at: '2026-12-17T10:00:00.000Z',
  };

  it("names the Probe's country and says it is the Viewer's, looked up but never stored", () => {
    expect(originStatementText(probeIn('DE'), [])).toBe(
      'Measured from a Probe in Germany, the country your IP address is in. ' +
        'Voyager looks your country up on its own server, uses it only to choose the Probe, and never stores it.',
    );
  });

  it('says the default location was used when the Probe location fell back', () => {
    expect(originStatementText(probeIn('US'), [fallback])).toBe(
      "Measured from a Probe in the United States, Voyager's default location, because your country had no Probe " +
        "or couldn't be told from your IP address.",
    );
  });

  it("names the Probe by its label when its country isn't known", () => {
    expect(originStatementText(probeIn(null, 'Globalping probe (AS3320)'), [])).toBe(
      'Measured from Globalping probe (AS3320), chosen by the country your IP address is in. ' +
        'Voyager looks your country up on its own server, uses it only to choose the Probe, and never stores it.',
    );
  });

  it("says a Trace from Voyager's own server was not chosen by the Viewer's country", () => {
    const server: Origin = { ...probeIn('US'), kind: 'server', label: 'Voyager API (local)' };
    expect(originStatementText(server, [])).toBe("Measured from Voyager's own server (Voyager API (local)).");
  });
});

describe('selectionDetails: the popup of the selected Hop or the Origin (FR-17)', () => {
  const origin: Origin = {
    kind: 'probe',
    label: 'Globalping probe, Ashburn, US (AS14618)',
    network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
    location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
  };
  const hops: Hop[] = [
    { index: 1, kind: 'internal', enriched: false, rtt: RTT },
    { index: 2, kind: 'silent', enriched: false, lossPercent: 100 },
  ];
  const trace = { origin, hops, destinationIp: null };

  it("gives the selected Hop's popup", () => {
    expect(selectionDetails(2, trace)).toMatchObject({ name: 'Hop 2', reason: 'Silent: did not answer' });
  });

  it("gives the Origin's popup when the Origin is selected", () => {
    expect(selectionDetails('origin', trace)).toMatchObject({ name: 'Origin', title: 'Origin' });
  });

  it('gives no popup when nothing is selected, or the selection is not in the Trace', () => {
    expect(selectionDetails(null, trace)).toBeNull();
    expect(selectionDetails(7, trace)).toBeNull();
    expect(selectionDetails('origin', { ...trace, origin: null })).toBeNull();
  });

  it('titles the selected Hop that is the Destination as the Destination', () => {
    const destination: Hop = {
      index: 3,
      kind: 'responding',
      enriched: false,
      ip: '203.0.113.9',
      hostname: null,
      rtt: RTT,
      lossPercent: 0,
      network: { asn: null, organisation: null },
      location: { city: null, country: null, point: null, accuracyRadiusKm: null },
      placement: { placed: false, reason: 'pending' },
    };
    const details = selectionDetails(3, { origin, hops: [destination], destinationIp: '203.0.113.9' });
    expect(details?.title).toBe('Destination (Hop 3)');
  });
});
