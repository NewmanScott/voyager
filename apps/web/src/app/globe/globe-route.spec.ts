import type { DelegationPath, DelegationReply, Hop, Origin } from '@voyager/contracts';
import { routeOutline, toGlobeRoute, type GlobeRouteInput } from './globe-route';

const ASHBURN: Origin = {
  kind: 'probe',
  label: 'Globalping probe, Ashburn, US (AS14618)',
  network: { asn: 14618, organisation: 'Amazon.com, Inc.' },
  location: { city: 'Ashburn', country: 'US', point: { lat: 39.04, lng: -77.49 }, accuracyRadiusKm: 20 },
};

function input(overrides: Partial<GlobeRouteInput> = {}): GlobeRouteInput {
  return {
    phase: 'ready',
    origin: ASHBURN,
    destinationIp: '203.0.113.9',
    hops: [],
    highlightedHop: null,
    selectedHop: null,
    delegationPath: null,
    ...overrides,
  };
}

describe('toGlobeRoute: the Origin (FR-15)', () => {
  it('draws the Origin at its point, labelled approximate', () => {
    const markers = toGlobeRoute(input()).markers;
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      id: 'origin',
      kind: 'origin',
      hopIndex: null,
      lat: 39.04,
      lng: -77.49,
      faint: false,
      label: 'Origin: Ashburn, US (approximate)',
    });
  });

  it('draws no Origin before it is known, or when it has no point', () => {
    expect(toGlobeRoute(input({ origin: null })).markers).toEqual([]);
    const noPoint = { ...ASHBURN, location: { ...ASHBURN.location, point: null } };
    expect(toGlobeRoute(input({ origin: noPoint })).markers).toEqual([]);
  });
});

type RespondingHop = Extract<Hop, { kind: 'responding' }>;

/** A Responding Hop, Placed in Washington unless `overrides` say otherwise. */
function responding(index: number, avgMs: number, overrides: Partial<RespondingHop> = {}): RespondingHop {
  return {
    index,
    kind: 'responding',
    enriched: true,
    ip: `192.0.2.${index}`,
    hostname: null,
    rtt: { minMs: avgMs, avgMs, maxMs: avgMs, samples: 3 },
    lossPercent: 0,
    network: { asn: null, organisation: null },
    location: { city: 'Washington', country: 'US', point: { lat: 38.9, lng: -77.04 }, accuracyRadiusKm: 20 },
    placement: { placed: true, source: 'geolite2' },
    ...overrides,
  };
}

const LONDON = { location: { city: 'London', country: 'GB', point: { lat: 51.5, lng: -0.1 }, accuracyRadiusKm: 20 } };

const silent = (index: number): Hop => ({ index, kind: 'silent', enriched: false, lossPercent: 100 });
const internal = (index: number, avgMs: number): Hop => ({
  index,
  kind: 'internal',
  enriched: false,
  rtt: { minMs: avgMs, avgMs, maxMs: avgMs, samples: 3 },
});

describe('toGlobeRoute: Hops (FR-15)', () => {
  it('draws a Placed Hop at its point, labelled with its TTL and approximate location', () => {
    const [, hop] = toGlobeRoute(input({ hops: [responding(3, 10)] })).markers;
    expect(hop).toMatchObject({
      id: 'hop-3',
      kind: 'hop',
      hopIndex: 3,
      lat: 38.9,
      lng: -77.04,
      faint: false,
      label: 'Hop 3: Washington, US (approximate)',
    });
  });

  it('never draws an Unplaced, Silent or Internal Hop', () => {
    const hops: Hop[] = [
      internal(1, 0.5),
      silent(2),
      responding(3, 2, { enriched: false, placement: { placed: false, reason: 'pending' } }),
      responding(4, 3, { placement: { placed: false, reason: 'implausible' } }),
      responding(5, 4, {
        location: { city: null, country: 'US', point: null, accuracyRadiusKm: null },
        placement: { placed: false, reason: 'country-only' },
      }),
    ];
    expect(toGlobeRoute(input({ hops })).markers.map((marker) => marker.id)).toEqual(['origin']);
  });

  it('colours Placed Hops on one hue, from pale at 0 ms to deep at the largest average RTT of the Trace', () => {
    const hops = [responding(2, 0), responding(3, 20), internal(4, 25), responding(5, 40)];
    const colours = toGlobeRoute(input({ hops })).markers.filter((m) => m.kind === 'hop').map((m) => m.colour);
    expect(colours).toEqual(['hsl(28 100% 85%)', 'hsl(28 100% 67.5%)', 'hsl(28 100% 50%)']);
  });

  it('sets the deep end of the scale by the Placed Hops only, so a Hop not drawn cannot wash it out', () => {
    const hops = [
      responding(2, 20),
      internal(3, 500),
      responding(4, 400, { placement: { placed: false, reason: 'implausible' } }),
      responding(5, 40),
    ];
    const colours = toGlobeRoute(input({ hops })).markers.filter((m) => m.kind === 'hop').map((m) => m.colour);
    expect(colours).toEqual(['hsl(28 100% 67.5%)', 'hsl(28 100% 50%)']);
  });

  it('colours a Hop pale when every RTT is 0 ms', () => {
    expect(toGlobeRoute(input({ hops: [responding(2, 0)] })).markers[1]?.colour).toBe('hsl(28 100% 85%)');
  });
});

describe('toGlobeRoute: faint while tracing', () => {
  it('draws every marker faint until the Trace is ready, and keeps them faint if it fails', () => {
    for (const phase of ['tracing', 'enriching', 'failed'] as const) {
      const markers = toGlobeRoute(input({ phase, hops: [responding(2, 1)] })).markers;
      expect(markers.map((marker) => marker.faint)).toEqual([true, true]);
    }
  });
});

describe('toGlobeRoute: the Destination (FR-15)', () => {
  it('draws the Hop that is the Destination as the Destination marker', () => {
    const hops = [responding(2, 1), responding(3, 4, { ip: '203.0.113.9' })];
    expect(toGlobeRoute(input({ hops })).markers[2]).toMatchObject({
      id: 'destination',
      kind: 'destination',
      hopIndex: 3,
      colour: 'hsl(28 100% 50%)',
      label: 'Destination (Hop 3): Washington, US (approximate)',
    });
  });

  it('draws no Destination when the Hop that is the Destination is Unplaced', () => {
    const hops = [responding(3, 4, { ip: '203.0.113.9', placement: { placed: false, reason: 'implausible' } })];
    expect(toGlobeRoute(input({ hops })).markers.map((marker) => marker.kind)).toEqual(['origin']);
  });

  it('draws only the first Placed Hop at the Destination IP when the Destination answers at several TTLs', () => {
    const hops = [responding(2, 1), responding(3, 4, { ip: '203.0.113.9' }), responding(4, 5, { ip: '203.0.113.9' })];
    const { markers, arcs } = toGlobeRoute(input({ hops }));
    expect(markers.map((marker) => [marker.id, marker.hopIndex])).toEqual([
      ['origin', null],
      ['hop-2', 2],
      ['destination', 3],
    ]);
    expect(new Set(arcs.map((arc) => arc.id)).size).toBe(arcs.length);
  });

  it('draws no Destination when the Route did not reach it', () => {
    const hops = [responding(2, 1)];
    expect(toGlobeRoute(input({ hops })).markers.map((marker) => marker.kind)).toEqual(['origin', 'hop']);
  });
});

describe('toGlobeRoute: arcs (FR-15)', () => {
  it('joins consecutive Placed markers from the Origin to the Destination', () => {
    const hops = [responding(1, 1), responding(2, 2), responding(3, 4, { ip: '203.0.113.9' })];
    const arcs = toGlobeRoute(input({ hops })).arcs;
    expect(arcs.map((arc) => arc.id)).toEqual(['origin-hop-1', 'hop-1-hop-2', 'hop-2-destination']);
    expect(arcs[0]).toMatchObject({ startLat: 39.04, startLng: -77.49, endLat: 38.9, endLng: -77.04 });
  });

  it('draws an arc between adjacent TTLs solid, with no label', () => {
    const [arc] = toGlobeRoute(input({ hops: [responding(1, 1)] })).arcs;
    expect(arc).toMatchObject({ dashed: false, hiddenHops: 0, label: null });
  });

  it('dashes an arc over Hops that are not Placed and says how many are not shown', () => {
    const hops = [
      internal(1, 0.5),
      silent(2),
      responding(3, 2, { placement: { placed: false, reason: 'no-location' } }),
      responding(4, 3),
      silent(5),
      responding(6, 4),
    ];
    const arcs = toGlobeRoute(input({ hops })).arcs;
    expect(arcs.map(({ dashed, hiddenHops, label }) => ({ dashed, hiddenHops, label }))).toEqual([
      { dashed: true, hiddenHops: 3, label: '3 hops not shown: 1 internal, 1 silent, 1 unplaced' },
      { dashed: true, hiddenHops: 1, label: '1 hop not shown (silent)' },
    ]);
  });

  it('breaks the Hops not shown down by kind, counting every Responding Hop not Placed as unplaced', () => {
    const hops = [
      internal(1, 0.5),
      internal(2, 0.6),
      responding(3, 1, { enriched: false, placement: { placed: false, reason: 'pending' } }),
      internal(4, 0.7),
      silent(5),
      responding(6, 2, { placement: { placed: false, reason: 'implausible' } }),
      responding(7, 3, { placement: { placed: false, reason: 'no-location' } }),
      responding(8, 4),
    ];
    expect(toGlobeRoute(input({ hops })).arcs[0]?.label).toBe('7 hops not shown: 3 internal, 1 silent, 3 unplaced');
  });

  it('keeps the short form for a gap of one kind', () => {
    const unplaced = { placement: { placed: false, reason: 'country-only' } } as const;
    const hops = [responding(1, 1, unplaced), responding(2, 2, unplaced), responding(3, 3)];
    expect(toGlobeRoute(input({ hops })).arcs[0]?.label).toBe('2 hops not shown (unplaced)');
  });

  it('gives no breakdown while some Hops of the gap have not arrived, rather than a kind it cannot know', () => {
    const hops = [silent(1), responding(4, 1)];
    expect(toGlobeRoute(input({ phase: 'tracing', hops })).arcs[0]?.label).toBe('3 hops not shown');
  });

  it('gives no breakdown when a Hop of the gap is Placed but has no point to draw', () => {
    const noPoint = { ...LONDON.location, point: null };
    const hops = [silent(1), responding(2, 1, { location: noPoint }), responding(3, 2)];
    expect(toGlobeRoute(input({ hops })).arcs[0]?.label).toBe('2 hops not shown');
  });

  it('labels each dashed arc halfway along the great circle between its two markers', () => {
    const equator = { ...ASHBURN, location: { ...ASHBURN.location, point: { lat: 0, lng: 0 } } };
    const far = responding(3, 1, {
      location: { city: 'Somewhere', country: 'ID', point: { lat: 0, lng: 90 }, accuracyRadiusKm: 20 },
    });
    const { labels } = toGlobeRoute(input({ origin: equator, hops: [far, responding(4, 2)] }));
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ id: 'origin-hop-3', text: '2 hops not shown' });
    expect(labels[0]?.lat).toBeCloseTo(0);
    expect(labels[0]?.lng).toBeCloseTo(45);
  });

  it('draws no arc to a Hop before the first marker, and none without two markers', () => {
    expect(toGlobeRoute(input({ hops: [] })).arcs).toEqual([]);
    expect(toGlobeRoute(input({ origin: null, hops: [responding(2, 1)] })).arcs).toEqual([]);
  });

  it('draws arcs faint until the Trace is ready', () => {
    const [arc] = toGlobeRoute(input({ phase: 'enriching', hops: [responding(1, 1)] })).arcs;
    expect(arc?.faint).toBe(true);
  });

  it('leaves out the label of an arc shorter than 3° of great circle, so it never covers a marker', () => {
    const nearby = { location: { city: 'Leesburg', country: 'US', point: { lat: 39.04, lng: -74.5 }, accuracyRadiusKm: 20 } };
    const beyond = { location: { city: 'Trenton', country: 'US', point: { lat: 39.04, lng: -73.5 }, accuracyRadiusKm: 20 } };
    const short = toGlobeRoute(input({ hops: [silent(1), responding(2, 1, nearby)] }));
    expect(short.arcs[0]?.label).toBe('1 hop not shown (silent)');
    expect(short.labels).toEqual([]);
    expect(toGlobeRoute(input({ hops: [silent(1), responding(2, 1, beyond)] })).labels).toHaveLength(1);
  });

  it('draws gap labels faint until the Trace is ready', () => {
    const hops = [silent(1), responding(2, 1, LONDON)];
    expect(toGlobeRoute(input({ phase: 'tracing', hops })).labels.map((label) => label.faint)).toEqual([true]);
    expect(toGlobeRoute(input({ phase: 'ready', hops })).labels.map((label) => label.faint)).toEqual([false]);
  });
});

describe('toGlobeRoute: the highlighted and the selected Hop (FR-14, FR-17)', () => {
  const hops = [responding(1, 1), responding(2, 2, { ip: '203.0.113.9' })];
  const flags = (overrides: Partial<GlobeRouteInput>) =>
    toGlobeRoute(input({ hops, ...overrides })).markers.map(({ id, highlighted, selected }) => [id, highlighted, selected]);

  it('highlights the marker of the highlighted Hop, the Destination included', () => {
    expect(flags({ highlightedHop: 2 })).toEqual([
      ['origin', false, false],
      ['hop-1', false, false],
      ['destination', true, false],
    ]);
  });

  it('marks the marker of the selected Hop, or the Origin, as the one with the popup', () => {
    expect(flags({ selectedHop: 1, highlightedHop: 'origin' })).toEqual([
      ['origin', true, false],
      ['hop-1', false, true],
      ['destination', false, false],
    ]);
    expect(flags({ selectedHop: 'origin' }).filter(([, , selected]) => selected)).toEqual([['origin', false, true]]);
  });

  it('marks no marker for a Hop that has none', () => {
    expect(flags({ selectedHop: 7, highlightedHop: 7 }).flatMap(([, highlighted, selected]) => [highlighted, selected])).not.toContain(true);
  });
});

describe('routeOutline: the Route as text, without WebGL (FR-27)', () => {
  it('lists the Origin, Placed Hops and Destination in order, with the Hops not shown between them', () => {
    const hops = [silent(1), silent(2), responding(3, 2), responding(4, 3), silent(5), responding(6, 4, { ip: '203.0.113.9' })];
    expect(routeOutline(toGlobeRoute(input({ hops })))).toEqual([
      'Origin: Ashburn, US (approximate)',
      '2 hops not shown (silent)',
      'Hop 3: Washington, US (approximate)',
      'Hop 4: Washington, US (approximate)',
      '1 hop not shown (silent)',
      'Destination (Hop 6): Washington, US (approximate)',
    ]);
  });
});

/** A Responding Hop GeoLite2 locates only to `country`, which passed the API's edge check (#45). */
function countryOnly(index: number, country: string, overrides: Partial<RespondingHop> = {}): RespondingHop {
  return responding(index, 10, {
    location: { city: null, country, point: null, accuracyRadiusKm: null },
    placement: { placed: false, reason: 'country-only' },
    ...overrides,
  });
}

describe('toGlobeRoute: countries of country-only Hops (#45)', () => {
  it('shades the country of a country-only Hop, labelled with the Hop and the country', () => {
    const { countries, markers } = toGlobeRoute(input({ hops: [countryOnly(4, 'SE')] }));
    expect(countries).toEqual([
      {
        id: 'country-SE',
        country: 'SE',
        hops: [{ index: 4, label: 'Hop 4: 192.0.2.4' }],
        label: 'Hop 4: somewhere in Sweden (country only)',
        faint: false,
        highlighted: false,
        selected: false,
      },
    ]);
    expect(markers.map((marker) => marker.id)).toEqual(['origin']);
  });

  it('shades a country once for all its Hops, writing runs of consecutive Hops as a range', () => {
    const hops = [countryOnly(2, 'SE'), responding(3, 10), countryOnly(4, 'SE'), countryOnly(5, 'SE'), countryOnly(6, 'SE'), countryOnly(7, 'DE')];
    const { countries } = toGlobeRoute(input({ hops }));
    expect(countries.map(({ country, label, hops: of }) => [country, label, of.map((hop) => hop.index)])).toEqual([
      ['SE', 'Hop 2, 4–6: somewhere in Sweden (country only)', [2, 4, 5, 6]],
      ['DE', 'Hop 7: somewhere in Germany (country only)', [7]],
    ]);
  });

  it('names a country Intl does not know by its code', () => {
    expect(toGlobeRoute(input({ hops: [countryOnly(4, 'AA')] })).countries[0]?.label).toBe('Hop 4: somewhere in AA (country only)');
  });

  it('shades no country for a Hop that is placed, implausible, not yet enriched, or has no country', () => {
    const hops: Hop[] = [
      responding(1, 10),
      countryOnly(2, 'SE', { placement: { placed: false, reason: 'implausible' } }),
      countryOnly(3, 'SE', { enriched: false, placement: { placed: false, reason: 'pending' } }),
      countryOnly(4, 'SE', { location: { city: 'Stockholm', country: null, point: null, accuracyRadiusKm: null } }),
      silent(5),
    ];
    expect(toGlobeRoute(input({ hops })).countries).toEqual([]);
  });

  it('shades no country for a code that is not ISO 3166-1 alpha-2, which has no shape', () => {
    expect(toGlobeRoute(input({ hops: [countryOnly(4, 'Sweden'), countryOnly(5, 'se')] })).countries).toEqual([]);
  });

  it('marks a country highlighted or selected when one of its Hops is, and faint until the Trace is ready', () => {
    const hops = [countryOnly(4, 'SE'), countryOnly(5, 'DE')];
    const { countries } = toGlobeRoute(input({ phase: 'enriching', hops, highlightedHop: 4, selectedHop: 5 }));
    expect(countries.map(({ country, highlighted, selected, faint }) => ({ country, highlighted, selected, faint }))).toEqual([
      { country: 'SE', highlighted: true, selected: false, faint: true },
      { country: 'DE', highlighted: false, selected: true, faint: true },
    ]);
  });
});

/** A name server's reply, Placed in London unless `overrides` say otherwise. */
function reply(zone: string, server: string, ip: string | null, overrides: Partial<DelegationReply> = {}): DelegationReply {
  return { zone, server, ip, timeMs: 10, ...LONDON, placement: { placed: true, source: 'ipmap' }, ...overrides };
}

const NOWHERE = { location: { city: null, country: null, point: null, accuracyRadiusKm: null } };

/** Root and .com answered by anycast copies, .example by an address IPmap places, the Answer by a hostname only. */
const DELEGATION_PATH: DelegationPath = {
  referrals: [
    reply('.', 'l.root-servers.net', '192.0.2.53', { placement: { placed: false, reason: 'anycast' } }),
    reply('com.', 'd.gtld-servers.net', '192.0.2.54', { placement: { placed: false, reason: 'anycast' } }),
    reply('example.com.', 'ns1.example.net', '192.0.2.55'),
  ],
  answer: { ...reply('www.example.com.', 'ns2.example.net', null, { ...NOWHERE, placement: { placed: false, reason: 'no-location' } }), alias: null },
};

describe('toGlobeRoute: name servers on the Delegation Path (#94)', () => {
  it('draws only the name servers that are Placed, labelled with their zone, server and approximate location', () => {
    expect(toGlobeRoute(input({ delegationPath: DELEGATION_PATH })).nameServers).toEqual([
      {
        id: 'name-server-2',
        lat: 51.5,
        lng: -0.1,
        zone: 'example.com',
        label: 'Name server for example.com: ns1.example.net, London, GB (approximate)',
        faint: false,
      },
    ]);
  });

  it('draws them faint until the Trace is ready', () => {
    const [server] = toGlobeRoute(input({ phase: 'tracing', delegationPath: DELEGATION_PATH })).nameServers;
    expect(server?.faint).toBe(true);
  });

  it('leaves the Route alone: no name server becomes a marker, or an end of an arc', () => {
    const hops = [responding(1, 5), responding(2, 9, { ip: '203.0.113.9', ...LONDON })];
    const without = toGlobeRoute(input({ hops }));
    const withPath = toGlobeRoute(input({ hops, delegationPath: DELEGATION_PATH }));
    expect(withPath.markers).toEqual(without.markers);
    expect(withPath.arcs).toEqual(without.arcs);
  });

  it('has no name servers without a Delegation Path', () => {
    expect(toGlobeRoute(input()).nameServers).toEqual([]);
  });

  it('leaves the name servers out of the Route as text: no packet passes them', () => {
    expect(routeOutline(toGlobeRoute(input({ delegationPath: DELEGATION_PATH })))).toEqual(['Origin: Ashburn, US (approximate)']);
  });
});
