import { type Signal, type WritableSignal, signal } from '@angular/core';
import { render, screen, within } from '@testing-library/angular';
import { CountryCode, type CountryShape } from '@voyager/contracts';
import type { GlobeInstance } from 'globe.gl';
import { GLOBE_LIBRARY, GlobeViewComponent, type GlobeLibrary, type HopFocus } from './globe-view';
import { KEEPS_POPUP } from '../trace/selection';
import type { GlobeArc, GlobeCountry, GlobeLabel, GlobeMarker } from './globe-route';
import { ARC_ALTITUDE_AUTO_SCALE, type PacketPoint } from './replay';
import type { ViewerMarker } from '../viewer/viewer-location';

type Call = [method: string, args: unknown[]];

/** Stands in for globe.gl, which needs WebGL: records every chained call it receives. */
class FakeGlobe {
  static readonly instances: FakeGlobe[] = [];
  readonly calls: Call[] = [];
  pov = { lat: 10, lng: 20, altitude: 2 };
  /** The globe's own material, as three.js would give it: the ocean. */
  readonly material = {
    colour: '',
    specularColour: '',
    shininess: 30,
    color: { set: (value: string) => (this.material.colour = value) },
    specular: { set: (value: string) => (this.material.specularColour = value) },
  };
  readonly instance: GlobeInstance;

  constructor(readonly element: HTMLElement) {
    FakeGlobe.instances.push(this);
    const proxy: object = new Proxy(
      {},
      {
        get: (_target, method) => {
          if (typeof method !== 'string' || method === 'then') return undefined;
          return (...args: unknown[]) => {
            this.calls.push([method, args]);
            if (method === 'pointOfView' && args.length === 0) return this.pov;
            if (method === 'globeMaterial' && args.length === 0) return this.material;
            // A stand-in projection: x follows longitude, y latitude, from (300, 200).
            if (method === 'getScreenCoords') return { x: 300 + (args[1] as number), y: 200 - (args[0] as number) };
            return proxy;
          };
        },
      },
    );
    this.instance = proxy as GlobeInstance;
  }

  /** The arguments of the last call to `method`. */
  last(method: string): unknown[] | undefined {
    return [...this.calls].reverse().find(([name]) => name === method)?.[1];
  }

  called(method: string): boolean {
    return this.calls.some(([name]) => name === method);
  }
}

const LAND = [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [] } }];

/** Sweden's shape, with the point inside it where Natural Earth puts its label. Singapore has none at 110m. */
const SWEDEN: CountryShape = {
  country: CountryCode.parse('SE'),
  interiorPoint: { lat: 65.85, lng: 19.01 },
  geometry: { type: 'Polygon', coordinates: [] },
};

const libraryOf = (countries: () => Promise<CountryShape[]> = () => Promise.resolve([SWEDEN])): GlobeLibrary => ({
  Globe: function Globe(element: HTMLElement) {
    return new FakeGlobe(element).instance;
  } as unknown as GlobeLibrary['Globe'],
  land: LAND,
  countries,
});

const ORIGIN: GlobeMarker = {
  id: 'origin',
  kind: 'origin',
  hopIndex: null,
  lat: 39.04,
  lng: -77.49,
  colour: '#e5e7eb',
  faint: false,
  label: 'Origin: Ashburn, US (approximate)',
  highlighted: false,
  selected: false,
};
const HOP: GlobeMarker = {
  id: 'hop-4',
  kind: 'hop',
  hopIndex: 4,
  lat: 51.5,
  lng: -0.1,
  colour: 'hsl(28 100% 50%)',
  faint: true,
  label: 'Hop 4: London, GB (approximate)',
  highlighted: false,
  selected: false,
};
const GAP: GlobeArc = {
  id: 'origin-hop-4',
  fromId: 'origin',
  toId: 'hop-4',
  startLat: 39.04,
  startLng: -77.49,
  endLat: 51.5,
  endLng: -0.1,
  hiddenHops: 3,
  dashed: true,
  label: '3 hops not shown',
  faint: true,
};
const LABEL: GlobeLabel = { id: 'origin-hop-4', text: '3 hops not shown', lat: 50, lng: -40, faint: false };
const SOLID: GlobeArc = { ...GAP, id: 'solid', hiddenHops: 0, dashed: false, label: null, faint: false };

const IN_SWEDEN: GlobeCountry = {
  id: 'country-SE',
  country: CountryCode.parse('SE'),
  hops: [
    { index: 5, label: 'Hop 5: 192.0.2.5' },
    { index: 6, label: 'Hop 6: 192.0.2.6' },
  ],
  label: 'Hop 5–6: somewhere in Sweden (country only)',
  faint: false,
  highlighted: false,
  selected: false,
};
const IN_SINGAPORE: GlobeCountry = { ...IN_SWEDEN, id: 'country-SG', country: CountryCode.parse('SG'), label: 'Hop 5–6: somewhere in Singapore (country only)' };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function renderGlobe(
  inputs: {
    markers?: GlobeMarker[];
    arcs?: GlobeArc[];
    labels?: GlobeLabel[];
    countries?: GlobeCountry[];
    focusedHopId?: HopFocus | null;
    packet?: Signal<PacketPoint | null>;
    viewer?: ViewerMarker | null;
  } = {},
  load: () => Promise<GlobeLibrary> = () => Promise.resolve(libraryOf()),
) {
  FakeGlobe.instances.length = 0;
  const markerClick = vi.fn<(marker: GlobeMarker) => void>();
  const markerHover = vi.fn<(marker: GlobeMarker | null) => void>();
  const loadFailure = vi.fn<() => void>();
  const countryHopPick = vi.fn<(hopIndex: number) => void>();
  const countryShapesLoad = vi.fn<(countries: ReadonlySet<CountryCode>) => void>();
  const view = await render(GlobeViewComponent, {
    inputs: { markers: [ORIGIN, HOP], arcs: [GAP], labels: [LABEL], countries: [], focusedHopId: null, viewer: null, ...inputs },
    on: { markerClick, markerHover, loadFailure, countryHopPick, countryShapesLoad },
    providers: [{ provide: GLOBE_LIBRARY, useValue: load }],
  });
  await settle();
  view.detectChanges();
  // The country shapes load once the first country is given.
  await settle();
  view.detectChanges();
  return { ...view, markerClick, markerHover, loadFailure, countryHopPick, countryShapesLoad, globe: () => FakeGlobe.instances[0] };
}

/** The HTML element globe.gl would place for the datum at `index` of `htmlElementsData`. */
function htmlElementAt(globe: FakeGlobe, index: number): HTMLElement {
  const [data] = globe.last('htmlElementsData') ?? [];
  const [toElement] = globe.last('htmlElement') ?? [];
  if (!Array.isArray(data) || typeof toElement !== 'function') throw new Error('No HTML elements given to the globe');
  return (toElement as (datum: unknown) => HTMLElement)(data[index]);
}

/** Renders the globe with a popup given to it, as the page does. */
async function renderWithPopup(markers: GlobeMarker[], countries: GlobeCountry[] = []) {
  FakeGlobe.instances.length = 0;
  const view = await render(
    `<app-globe-view [markers]="markers" [arcs]="[]" [labels]="[]" [countries]="countries"><p>Popup of Hop 4</p></app-globe-view>`,
    {
      imports: [GlobeViewComponent],
      componentProperties: { markers, countries },
      providers: [{ provide: GLOBE_LIBRARY, useValue: () => Promise.resolve(libraryOf()) }],
    },
  );
  await settle();
  view.detectChanges();
  await settle();
  view.detectChanges();
  const globe = FakeGlobe.instances[0];
  if (!globe) throw new Error('no globe');
  return { ...view, globe };
}

describe('GlobeViewComponent: the Replay packet (FR-19)', () => {
  const PACKET: PacketPoint = { lat: 45, lng: -40, altitude: 0.2 };
  let packet: WritableSignal<PacketPoint | null>;
  beforeEach(() => {
    packet = signal(PACKET);
  });

  /**
   * The packet is placed over the globe by the view itself, at its point's place on screen, so a
   * Replay frame never makes globe.gl draw the scene again (#77).
   */
  const packetIn = (container: Element) => container.querySelector<HTMLElement>('.globe-packet');

  it('draws the packet at its point on screen, above the globe on its arc', async () => {
    const { globe, container } = await renderGlobe({ packet });

    expect(globe()?.last('getScreenCoords')).toEqual([45, -40, 0.2]);
    const dot = packetIn(container);
    expect(dot?.hidden).toBe(false);
    expect(dot?.style.transform).toContain('translate(260px, 155px)');
    expect(dot?.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws no packet without a Replay', async () => {
    const { container } = await renderGlobe({ packet: signal(null) });

    expect(packetIn(container)).toBeNull();
  });

  it('moves the packet at once, handing globe.gl nothing to draw again (#77)', async () => {
    const { globe, detectChanges, container } = await renderGlobe({ packet });
    const fake = globe();
    if (!fake) throw new Error('no globe');
    const given = () => fake.calls.filter(([method]) => method.endsWith('Data')).length;
    const before = given();

    packet.set({ lat: 46, lng: -39, altitude: 0.21 });
    detectChanges();

    expect(packetIn(container)?.style.transform).toContain('translate(261px, 154px)');
    expect(given()).toBe(before);
  });

  it('hides the packet while the globe is between it and the camera, as it hides the markers', async () => {
    const { detectChanges, container } = await renderGlobe({ packet });

    // The camera looks down on (10°, 20°): the far side of the Earth is out of sight.
    packet.set({ lat: -10, lng: -160, altitude: 0.2 });
    detectChanges();

    expect(packetIn(container)?.hidden).toBe(true);
  });

  it('changes nothing but the packet as it moves: no marker, label or popup is touched each frame (#68 P1)', async () => {
    const { globe, detectChanges, container } = await renderGlobe({ packet });
    const fake = globe();
    if (!fake) throw new Error('no globe');
    const [data] = fake.last('htmlElementsData') ?? [];
    if (!Array.isArray(data)) throw new Error('No HTML elements given to the globe');
    const changed: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target as Element;
        // The packet's own place is the one thing that changes.
        if (target.classList.contains('globe-packet') && record.attributeName === 'style') continue;
        changed.push(`${target.className} ${record.type} ${record.attributeName ?? ''}`);
      }
    });
    for (const target of [container, ...data.map((_datum, i) => htmlElementAt(fake, i))]) {
      observer.observe(target, { subtree: true, attributes: true, childList: true, characterData: true });
    }

    packet.set({ lat: 46, lng: -39, altitude: 0.21 });
    detectChanges();
    await settle();

    expect(changed).toEqual([]);
    observer.disconnect();
  });

  it('raises the arcs by the scale the packet follows', async () => {
    const { globe } = await renderGlobe();

    expect(globe()?.last('arcAltitudeAutoScale')).toEqual([ARC_ALTITUDE_AUTO_SCALE]);
  });
});

describe('GlobeViewComponent: the globe renders only while something on it changes (#77)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Whether globe.gl's render loop runs now, by the last call that started or stopped it. */
  const rendering = (fake: FakeGlobe | undefined) =>
    [...(fake?.calls ?? [])].reverse().find(([method]) => method === 'pauseAnimation' || method === 'resumeAnimation')?.[0] !==
    'pauseAnimation';

  it('stops rendering once the globe settles, even while a Replay plays', async () => {
    const packet = signal<PacketPoint | null>({ lat: 45, lng: -40, altitude: 0.2 });
    const { globe, detectChanges } = await renderGlobe({ packet });
    vi.advanceTimersByTime(5000);
    expect(rendering(globe())).toBe(false);

    packet.set({ lat: 46, lng: -39, altitude: 0.21 });
    detectChanges();
    expect(rendering(globe())).toBe(false);
  });

  it('renders again while the Route changes, and stops after', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe();
    vi.advanceTimersByTime(5000);

    await rerender({ partialUpdate: true, inputs: { arcs: [GAP, SOLID] } });
    detectChanges();
    expect(rendering(globe())).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(rendering(globe())).toBe(false);
  });

  it('resizes the globe once its box stops changing, as when the phone sheet is dragged, not on every step', async () => {
    let resized: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    const { globe } = await renderGlobe();
    const sizes = () => globe()?.calls.filter(([method]) => method === 'width').length ?? 0;
    const before = sizes();
    vi.advanceTimersByTime(5000);

    for (let step = 0; step < 5; step++) {
      resized?.();
      vi.advanceTimersByTime(50);
    }
    expect(sizes()).toBe(before);
    expect(rendering(globe())).toBe(false);

    vi.advanceTimersByTime(150);
    expect(sizes()).toBe(before + 1);
    expect(rendering(globe())).toBe(true);
    vi.unstubAllGlobals();
  });

  it('renders while the camera turns, and while the pointer is over the globe, for its hover and clicks', async () => {
    const { globe, container } = await renderGlobe();
    vi.advanceTimersByTime(5000);

    screen.getByRole('button', { name: 'Zoom in' }).click();
    expect(rendering(globe())).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(rendering(globe())).toBe(false);

    container.querySelector('.globe-canvas')?.dispatchEvent(new Event('pointermove'));
    expect(rendering(globe())).toBe(true);
  });
});

describe('GlobeViewComponent: the Viewer Location (FR-15, #26)', () => {
  const YOU: ViewerMarker = { point: { lat: 53.8, lng: -1.5 }, label: 'You (not the trace origin)' };

  /** The Viewer Location's element as globe.gl is given it, or `null`. */
  function viewerOf(fake: FakeGlobe) {
    const [data] = fake.last('htmlElementsData') ?? [];
    if (!Array.isArray(data)) throw new Error('No HTML elements given to the globe');
    const index = data.findIndex((_datum, i) => htmlElementAt(fake, i).classList.contains('globe-viewer'));
    if (index === -1) return null;
    const read = (method: string) => (fake.last(method)?.[0] as (datum: unknown) => number)(data[index]);
    return { element: htmlElementAt(fake, index), lat: read('htmlLat'), lng: read('htmlLng'), altitude: read('htmlAltitude') };
  }

  it('draws its own marker at its point, on the ground, labelled as not the trace origin', async () => {
    const { globe } = await renderGlobe({ viewer: YOU });
    const fake = globe();
    if (!fake) throw new Error('no globe');

    const viewer = viewerOf(fake);
    expect(viewer).toMatchObject({ lat: 53.8, lng: -1.5, altitude: 0 });
    expect(viewer?.element.title).toBe('You (not the trace origin)');
    expect(viewer?.element.getAttribute('aria-label')).toBe('You (not the trace origin)');
    expect(viewer?.element.classList.contains('globe-marker')).toBe(false);
  });

  it('joins it to nothing: the arcs are only the Route\'s', async () => {
    const { globe } = await renderGlobe({ viewer: YOU, arcs: [SOLID] });

    expect(globe()?.last('arcsData')).toEqual([[SOLID]]);
  });

  it('draws none until there is a point', async () => {
    const { globe } = await renderGlobe({ viewer: null });
    const fake = globe();
    if (!fake) throw new Error('no globe');

    expect(viewerOf(fake)).toBeNull();
  });

  it('frames the drawn Route and it together once it appears, never pushing the Route out of view', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe({ viewer: null });
    await rerender({ partialUpdate: true, inputs: { viewer: YOU } });
    detectChanges();

    const [view, ms] = globe()?.last('pointOfView') ?? [];
    expect(ms).toBe(600);
    // Aimed between the Origin (-77.49) and the Viewer Location (-1.5), and raised, never lowered, from the camera's 2.
    expect(view).toHaveProperty('altitude');
    const { lng, altitude } = view as { lng: number; altitude: number };
    expect(lng).toBeGreaterThan(-77.49);
    expect(lng).toBeLessThan(-1.5);
    expect(altitude).toBeGreaterThanOrEqual(2);
  });

  it('turns the camera to it once it appears, when there is no Route', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe({ markers: [], viewer: null });
    await rerender({ partialUpdate: true, inputs: { viewer: YOU } });
    detectChanges();

    expect(globe()?.last('pointOfView')).toEqual([{ lat: 53.8, lng: -1.5 }, 600]);
  });
});

describe('GlobeViewComponent (ADR-0001)', () => {
  it('creates the globe in its own container, with the land polygons', async () => {
    const { globe, container } = await renderGlobe();

    expect(globe()?.element).toBe(container.querySelector('.globe-canvas'));
    expect(globe()?.last('polygonsData')).toEqual([LAND]);
  });

  it('places each marker and each gap label at its point', async () => {
    const { globe } = await renderGlobe();
    const fake = globe();
    if (!fake) throw new Error('no globe');

    const [lat] = fake.last('htmlLat') ?? [];
    const [lng] = fake.last('htmlLng') ?? [];
    const [data] = fake.last('htmlElementsData') ?? [];
    const at = (datum: unknown) => [(lat as (d: unknown) => number)(datum), (lng as (d: unknown) => number)(datum)];
    expect(Array.isArray(data) && data.map(at)).toEqual([
      [39.04, -77.49],
      [51.5, -0.1],
      [50, -40],
    ]);
    expect(htmlElementAt(fake, 1).getAttribute('aria-label')).toBe('Hop 4: London, GB (approximate)');
    expect(htmlElementAt(fake, 2).textContent).toBe('3 hops not shown');
  });

  it('draws faint gap labels faint, like the markers and arcs', async () => {
    const { globe } = await renderGlobe({ labels: [LABEL, { ...LABEL, id: 'hop-4-hop-9', faint: true }] });
    const fake = globe();
    if (!fake) throw new Error('no globe');

    expect(htmlElementAt(fake, 2).classList).not.toContain('globe-gap-label--faint');
    expect(htmlElementAt(fake, 3).classList).toContain('globe-gap-label--faint');
  });

  it('gives each kind of marker its own shape, and draws faint markers faint', async () => {
    const { globe } = await renderGlobe();
    const fake = globe();
    if (!fake) throw new Error('no globe');

    const origin = htmlElementAt(fake, 0);
    const hop = htmlElementAt(fake, 1);
    expect(origin.classList).toContain('globe-marker--origin');
    expect(origin.classList).not.toContain('globe-marker--faint');
    expect(hop.classList).toContain('globe-marker--hop');
    expect(hop.classList).toContain('globe-marker--faint');
    expect(hop.style.getPropertyValue('--marker-colour')).toBe('hsl(28 100% 50%)');
  });

  it('draws the arcs, dashed over Hops not shown and solid between adjacent TTLs', async () => {
    const { globe } = await renderGlobe({ arcs: [GAP, SOLID] });
    const fake = globe();
    if (!fake) throw new Error('no globe');

    expect(fake.last('arcsData')).toEqual([[GAP, SOLID]]);
    const [dashGap] = fake.last('arcDashGap') ?? [];
    const gapOf = dashGap as (arc: GlobeArc) => number;
    expect(gapOf(GAP)).toBeGreaterThan(0);
    expect(gapOf(SOLID)).toBe(0);
    const [colour] = fake.last('arcColor') ?? [];
    const colourOf = colour as (arc: GlobeArc) => string;
    expect(colourOf(GAP)).not.toBe(colourOf(SOLID));
  });

  it('passes new markers and arcs to the same globe', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe();

    await rerender({ partialUpdate: true, inputs: { markers: [ORIGIN], arcs: [], labels: [] } });
    detectChanges();

    expect(FakeGlobe.instances).toHaveLength(1);
    const [data] = globe()?.last('htmlElementsData') ?? [];
    expect(data).toHaveLength(1);
    expect(globe()?.last('arcsData')).toEqual([[]]);
  });

  it('emits markerClick and markerHover from a marker', async () => {
    const { globe, markerClick, markerHover } = await renderGlobe();
    const fake = globe();
    if (!fake) throw new Error('no globe');
    const hop = htmlElementAt(fake, 1);

    hop.dispatchEvent(new MouseEvent('mouseenter'));
    hop.click();
    hop.dispatchEvent(new MouseEvent('mouseleave'));

    expect(markerClick).toHaveBeenCalledWith(HOP);
    expect(markerHover.mock.calls).toEqual([[HOP], [null]]);
  });

  it('highlights the marker of the highlighted Hop (FR-14)', async () => {
    const { globe } = await renderGlobe({ markers: [ORIGIN, { ...HOP, highlighted: true }] });
    const fake = globe();
    if (!fake) throw new Error('no globe');

    expect(htmlElementAt(fake, 0).classList).not.toContain('globe-marker--highlighted');
    expect(htmlElementAt(fake, 1).classList).toContain('globe-marker--highlighted');
  });

  it('keeps the same element for a marker when its highlight changes, so the one under the pointer stays (FR-14)', async () => {
    const { globe, rerender, detectChanges, fixture } = await renderGlobe();
    const fake = globe();
    if (!fake) throw new Error('no globe');
    const clicked: GlobeMarker[] = [];
    fixture.componentInstance.markerClick.subscribe((marker) => clicked.push(marker));
    const [before] = fake.last('htmlElementsData') ?? [];
    const element = htmlElementAt(fake, 1);

    const highlighted = { ...HOP, highlighted: true };
    await rerender({ partialUpdate: true, inputs: { markers: [ORIGIN, highlighted] } });
    detectChanges();

    // globe.gl keeps an element when it is given the same datum, and makes a new one otherwise.
    const [after] = fake.last('htmlElementsData') ?? [];
    expect(Array.isArray(after) && Array.isArray(before) && after[1] === before[1]).toBe(true);
    expect(htmlElementAt(fake, 1)).toBe(element);
    expect(element.classList).toContain('globe-marker--highlighted');
    element.click();
    expect(clicked).toEqual([highlighted]);
  });

  it('keeps the same element for a gap label whose text changes', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe();
    const fake = globe();
    if (!fake) throw new Error('no globe');
    const label = htmlElementAt(fake, 2);

    await rerender({ partialUpdate: true, inputs: { labels: [{ ...LABEL, text: '3 hops not shown (silent)', faint: true }] } });
    detectChanges();

    expect(htmlElementAt(fake, 2)).toBe(label);
    expect(label.textContent).toBe('3 hops not shown (silent)');
    expect(label.classList).toContain('globe-gap-label--faint');
  });

  it('lets a click on a marker pick its Hop without closing the popup first', async () => {
    const { globe } = await renderGlobe();
    const fake = globe();
    if (!fake) throw new Error('no globe');

    expect(htmlElementAt(fake, 1).hasAttribute(KEEPS_POPUP)).toBe(true);
  });

  it("attaches the popup to the selected Hop's marker, so it turns with the globe (FR-17)", async () => {
    const { globe } = await renderWithPopup([ORIGIN, { ...HOP, selected: true }]);

    const [data] = globe.last('htmlElementsData') ?? [];
    expect(data).toHaveLength(3);
    const [lat] = globe.last('htmlLat') ?? [];
    expect((lat as (datum: unknown) => number)(Array.isArray(data) ? data[2] : null)).toBe(51.5);
    expect(htmlElementAt(globe, 2).textContent).toContain('Popup of Hop 4');
  });

  it('shows no popup while no marker is selected: a Hop with no marker has its popup at its chip in the Hop strip', async () => {
    const { globe, container } = await renderWithPopup([ORIGIN, HOP]);

    expect(globe.last('htmlElementsData')?.[0]).toHaveLength(2);
    expect(container.querySelector<HTMLElement>('.globe-popup')?.hidden).toBe(true);
  });

  it('hides the popup again when its Hop no longer has a marker', async () => {
    const { globe, container, rerender, detectChanges } = await renderWithPopup([ORIGIN, { ...HOP, selected: true }]);
    expect(htmlElementAt(globe, 2).querySelector<HTMLElement>('.globe-popup')?.hidden).toBe(false);

    await rerender({ componentProperties: { markers: [ORIGIN, HOP], countries: [] } });
    detectChanges();

    expect(container.querySelector<HTMLElement>('.globe-view > .globe-popup')?.hidden).toBe(true);
  });

  it('points the camera at the focused Hop', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe();

    await rerender({ partialUpdate: true, inputs: { focusedHopId: { hopId: 4 } } });
    detectChanges();

    expect(globe()?.last('pointOfView')).toEqual([{ lat: 51.5, lng: -0.1 }, expect.any(Number)]);
  });

  it('points the camera at the focused Hop again on each request, even for the same Hop (FR-14)', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe({ focusedHopId: { hopId: 4 } });
    const pointed = () => globe()?.calls.filter(([method]) => method === 'pointOfView').length ?? 0;
    const before = pointed();

    await rerender({ partialUpdate: true, inputs: { focusedHopId: { hopId: 4 } } });
    detectChanges();

    expect(pointed()).toBe(before + 1);
    expect(globe()?.last('pointOfView')).toEqual([{ lat: 51.5, lng: -0.1 }, expect.any(Number)]);
  });

  it('leaves the camera where it is when Hops arrive while a Hop is focused', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe({ focusedHopId: { hopId: 4 } });
    const pointed = () => globe()?.calls.filter(([method]) => method === 'pointOfView').length;
    const before = pointed();

    const later: GlobeMarker = { ...HOP, id: 'hop-5', hopIndex: 5, lat: 48.9, lng: 2.3 };
    await rerender({ partialUpdate: true, inputs: { markers: [ORIGIN, HOP, later] } });
    detectChanges();

    expect(pointed()).toBe(before);
  });

  it('turns the camera to the first marker of a Route, and only then', async () => {
    const { globe, rerender, detectChanges } = await renderGlobe({ markers: [] });
    expect(globe()?.called('pointOfView')).toBe(false);

    await rerender({ partialUpdate: true, inputs: { markers: [ORIGIN] } });
    detectChanges();
    expect(globe()?.last('pointOfView')).toEqual([{ lat: 39.04, lng: -77.49 }, expect.any(Number)]);

    await rerender({ partialUpdate: true, inputs: { markers: [ORIGIN, HOP] } });
    detectChanges();
    expect(globe()?.calls.filter(([method]) => method === 'pointOfView')).toHaveLength(1);
  });

  it('frames the whole Route once it is ready, close in but no closer than a region (#68 D5)', async () => {
    const NEAR: GlobeMarker = { ...HOP, id: 'hop-5', hopIndex: 5, lat: 38.9, lng: -77.04 };
    const { globe, rerender, detectChanges } = await renderGlobe({ markers: [ORIGIN, NEAR] });
    const before = globe()?.calls.filter(([method]) => method === 'pointOfView').length ?? 0;

    await rerender({ partialUpdate: true, inputs: { routeReady: true } });
    detectChanges();

    const [view] = (globe()?.last('pointOfView') ?? []) as [{ lat: number; lng: number; altitude: number }];
    expect(globe()?.calls.filter(([method]) => method === 'pointOfView')).toHaveLength(before + 1);
    expect(view.lat).toBeCloseTo(38.97, 1);
    expect(view.lng).toBeCloseTo(-77.27, 1);
    // Two Hops 40 km apart: as close as a region, never down at street level.
    expect(view.altitude).toBe(1.2);

    // Ready once: Hops enriched later never pull the camera back.
    await rerender({ partialUpdate: true, inputs: { markers: [ORIGIN, { ...NEAR, faint: false }] } });
    detectChanges();
    expect(globe()?.calls.filter(([method]) => method === 'pointOfView')).toHaveLength(before + 1);
  });

  it('frames a Route that spans the globe from high enough to show all of it (#68 D5)', async () => {
    const FAR: GlobeMarker = { ...HOP, lat: -33.87, lng: 151.21 };
    const { globe, rerender, detectChanges } = await renderGlobe({ markers: [ORIGIN, FAR] });

    await rerender({ partialUpdate: true, inputs: { routeReady: true } });
    detectChanges();

    const [view] = (globe()?.last('pointOfView') ?? []) as [{ altitude: number }];
    expect(view.altitude).toBeGreaterThan(2);
  });

  it('paints the ocean a tone just above space, with no shine on it (#68 D8)', async () => {
    const { globe } = await renderGlobe();

    expect(globe()?.material).toMatchObject({ colour: '#131c36', specularColour: '#000000', shininess: 0 });
  });

  it('zooms in and out with the + and − buttons (FR-16)', async () => {
    const { globe } = await renderGlobe();

    screen.getByRole('button', { name: 'Zoom in' }).click();
    const [zoomedIn] = globe()?.last('pointOfView') ?? [];
    // Only the altitude changes: the camera stays over the same point.
    expect(Object.keys(zoomedIn ?? {})).toEqual(['altitude']);
    expect((zoomedIn as { altitude: number }).altitude).toBeLessThan(2);

    screen.getByRole('button', { name: 'Zoom out' }).click();
    const [zoomedOut] = globe()?.last('pointOfView') ?? [];
    expect((zoomedOut as { altitude: number }).altitude).toBeGreaterThan(2);
  });

  it('labels locations approximate (FR-18)', async () => {
    await renderGlobe();

    expect(screen.getByText('Locations are approximate.')).toBeTruthy();
  });

  it('says beside it what a Replay is while there is one, left to the controls for assistive technology (#68 D3)', async () => {
    const { rerender } = await renderGlobe();
    expect(screen.queryByText('A replay of measured round-trip times, not live packets.')).toBeNull();

    await rerender({ partialUpdate: true, inputs: { replaying: true } });

    const hint = screen.getByText('A replay of measured round-trip times, not live packets.');
    expect(hint.closest('.globe-caption')).not.toBeNull();
    expect(hint.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('says so when the globe cannot be loaded, and reports it so the popup can open elsewhere', async () => {
    const { loadFailure } = await renderGlobe({}, () => Promise.reject(new Error('chunk failed')));

    expect(screen.getByRole('status').textContent).toContain('The globe could not be loaded');
    expect(FakeGlobe.instances).toHaveLength(0);
    expect(loadFailure).toHaveBeenCalledOnce();
  });

  it('reports no failure when the globe loads', async () => {
    const { loadFailure } = await renderGlobe();

    expect(loadFailure).not.toHaveBeenCalled();
  });

  describe('countries of country-only Hops (#45)', () => {
    /** The shaded countries among the polygons given to the globe: those that are not land. */
    function shaded(globe: FakeGlobe): object[] {
      const [polygons] = globe.last('polygonsData') ?? [];
      return Array.isArray(polygons) ? (polygons as object[]).filter((polygon) => polygon !== LAND[0]) : [];
    }

    /** What globe.gl's polygon accessor `method` gives for `polygon`. */
    function polygonAccessor(globe: FakeGlobe, method: string, polygon: object): unknown {
      const [accessor] = globe.last(method) ?? [];
      if (typeof accessor !== 'function') throw new Error(`No ${method} accessor`);
      return (accessor as (polygon: object) => unknown)(polygon);
    }

    /** Where globe.gl would place the last HTML element it was given: [lat, lng]. */
    function lastElementPoint(globe: FakeGlobe): [number, number] {
      const [data] = globe.last('htmlElementsData') ?? [];
      const [lat] = globe.last('htmlLat') ?? [];
      const [lng] = globe.last('htmlLng') ?? [];
      if (!Array.isArray(data)) throw new Error('No HTML elements given to the globe');
      const last: unknown = data.at(-1);
      return [(lat as (datum: unknown) => number)(last), (lng as (datum: unknown) => number)(last)];
    }

    /** Clicks a polygon on the globe at a point, as globe.gl reports it. */
    function clickPolygon(globe: FakeGlobe, polygon: object, at: { lat: number; lng: number }): void {
      const [onClick] = globe.last('onPolygonClick') ?? [];
      if (typeof onClick !== 'function') throw new Error('No onPolygonClick');
      (onClick as (polygon: object, event: MouseEvent, at: object) => void)(polygon, new MouseEvent('click'), at);
    }

    it('shades each country that has a shape above the land, with its label, and none that has not', async () => {
      const { globe } = await renderGlobe({ countries: [IN_SWEDEN, IN_SINGAPORE] });
      const fake = globe();
      if (!fake) throw new Error('no globe');

      const [sweden, ...others] = shaded(fake);
      if (!sweden) throw new Error('Sweden is not shaded');
      expect(others).toEqual([]);
      expect(polygonAccessor(fake, 'polygonLabel', sweden)).toBe('Hop 5–6: somewhere in Sweden (country only)');
      expect(Number(polygonAccessor(fake, 'polygonAltitude', sweden))).toBeGreaterThan(Number(polygonAccessor(fake, 'polygonAltitude', LAND[0] ?? {})));
      expect(polygonAccessor(fake, 'polygonCapColor', sweden)).not.toBe(polygonAccessor(fake, 'polygonCapColor', LAND[0] ?? {}));
    });

    it('reports which countries have a shape once the shapes load, so the page knows where popups open', async () => {
      const { countryShapesLoad } = await renderGlobe({ countries: [IN_SWEDEN, IN_SINGAPORE] });

      expect(countryShapesLoad).toHaveBeenCalledExactlyOnceWith(new Set(['SE']));
    });

    it('shades a country faintly once the Trace is ready too: a see-through cap and a faint outline (#45)', async () => {
      const { globe } = await renderGlobe({ countries: [IN_SWEDEN] });
      const fake = globe();
      const sweden = fake && shaded(fake)[0];
      if (!fake || !sweden) throw new Error('Sweden is not shaded');
      const alpha = (colour: unknown) => Number(/rgba\(.*,\s*([\d.]+)\)/.exec(String(colour))?.[1]);

      expect(alpha(polygonAccessor(fake, 'polygonCapColor', sweden))).toBeLessThanOrEqual(0.25);
      expect(alpha(polygonAccessor(fake, 'polygonStrokeColor', sweden))).toBeLessThanOrEqual(0.4);
    });

    it('draws a highlighted country brighter, and a faint one fainter (FR-14)', async () => {
      const { globe, rerender, detectChanges } = await renderGlobe({ countries: [IN_SWEDEN] });
      const fake = globe();
      if (!fake) throw new Error('no globe');
      const colour = () => polygonAccessor(fake, 'polygonCapColor', shaded(fake)[0] ?? {});
      const plain = colour();

      await rerender({ partialUpdate: true, inputs: { countries: [{ ...IN_SWEDEN, highlighted: true }] } });
      detectChanges();
      const highlighted = colour();
      await rerender({ partialUpdate: true, inputs: { countries: [{ ...IN_SWEDEN, faint: true }] } });
      detectChanges();

      expect(new Set([plain, highlighted, colour()]).size).toBe(3);
    });

    it('loads the country shapes only once a country is to be shaded', async () => {
      const countries = vi.fn(() => Promise.resolve([SWEDEN]));
      const { rerender, detectChanges } = await renderGlobe({}, () => Promise.resolve(libraryOf(countries)));
      expect(countries).not.toHaveBeenCalled();

      await rerender({ partialUpdate: true, inputs: { countries: [IN_SWEDEN] } });
      detectChanges();
      await rerender({ partialUpdate: true, inputs: { countries: [IN_SWEDEN, IN_SINGAPORE] } });
      detectChanges();

      expect(countries).toHaveBeenCalledOnce();
    });

    it('still draws the markers and land when the country shapes cannot be loaded', async () => {
      const failing = () => Promise.reject(new Error('countries file failed'));
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { globe, loadFailure } = await renderGlobe({ countries: [IN_SWEDEN] }, () => Promise.resolve(libraryOf(failing)));
      const fake = globe();
      if (!fake) throw new Error('no globe');

      expect(shaded(fake)).toEqual([]);
      expect(fake.last('htmlElementsData')?.[0]).toHaveLength(3);
      expect(loadFailure).not.toHaveBeenCalled();
    });

    it("opens a list of the country's Hops where it is clicked; picking one asks for its popup and closes the list (FR-17)", async () => {
      const { globe, countryHopPick, detectChanges } = await renderGlobe({ countries: [IN_SWEDEN] });
      const fake = globe();
      const sweden = fake && shaded(fake)[0];
      if (!fake || !sweden) throw new Error('Sweden is not shaded');

      clickPolygon(fake, sweden, { lat: 60, lng: 15 });
      detectChanges();

      expect(lastElementPoint(fake)).toEqual([60, 15]);
      const atClick = within(htmlElementAt(fake, 3));
      expect(atClick.getByRole('dialog', { name: 'Hop 5–6: somewhere in Sweden (country only)' })).toBeTruthy();
      const pick = atClick.getByRole('button', { name: 'Hop 6: 192.0.2.6' });
      expect(pick.hasAttribute(KEEPS_POPUP)).toBe(true);

      pick.click();
      detectChanges();

      expect(countryHopPick).toHaveBeenCalledExactlyOnceWith(6);
      expect(fake.last('htmlElementsData')?.[0]).toHaveLength(3);
    });

    it('closes the list on Escape, or on a click on the land', async () => {
      const { globe, detectChanges } = await renderGlobe({ countries: [IN_SWEDEN] });
      const fake = globe();
      const sweden = fake && shaded(fake)[0];
      if (!fake || !sweden) throw new Error('Sweden is not shaded');

      const elements = () => fake.last('htmlElementsData')?.[0];
      clickPolygon(fake, sweden, { lat: 60, lng: 15 });
      detectChanges();
      expect(elements()).toHaveLength(4);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      detectChanges();
      expect(elements()).toHaveLength(3);

      clickPolygon(fake, sweden, { lat: 60, lng: 15 });
      detectChanges();
      clickPolygon(fake, LAND[0] ?? {}, { lat: 50, lng: 10 });
      detectChanges();
      expect(elements()).toHaveLength(3);
    });

    it("attaches the popup of a country's selected Hop where the country was clicked (FR-17)", async () => {
      const { globe, rerender, detectChanges } = await renderWithPopup([ORIGIN], [IN_SWEDEN]);
      const sweden = shaded(globe)[0];
      if (!sweden) throw new Error('Sweden is not shaded');
      clickPolygon(globe, sweden, { lat: 60, lng: 15 });
      detectChanges();
      within(htmlElementAt(globe, 1)).getByRole('button', { name: 'Hop 6: 192.0.2.6' }).click();

      await rerender({ componentProperties: { markers: [ORIGIN], countries: [{ ...IN_SWEDEN, selected: true }] } });
      detectChanges();

      expect(lastElementPoint(globe)).toEqual([60, 15]);
      expect(htmlElementAt(globe, 1).textContent).toContain('Popup of Hop 4');
    });

    it("attaches the popup of a country's Hop picked in the hop list at the point inside the country", async () => {
      const { globe } = await renderWithPopup([ORIGIN], [{ ...IN_SWEDEN, selected: true }]);

      expect(lastElementPoint(globe)).toEqual([65.85, 19.01]);
      expect(htmlElementAt(globe, 1).textContent).toContain('Popup of Hop 4');
    });

    it("points the camera at a focused Hop's country", async () => {
      const { globe, rerender, detectChanges } = await renderGlobe({ countries: [IN_SWEDEN] });

      await rerender({ partialUpdate: true, inputs: { focusedHopId: { hopId: 6 } } });
      detectChanges();

      expect(globe()?.last('pointOfView')).toEqual([{ lat: 65.85, lng: 19.01 }, expect.any(Number)]);
    });
  });

  it('tears the globe down when it is removed', async () => {
    const { globe, fixture } = await renderGlobe();

    fixture.destroy();

    expect(globe()?.called('_destructor')).toBe(true);
  });
});
