import { render, screen } from '@testing-library/angular';
import type { GlobeInstance } from 'globe.gl';
import { GLOBE_LIBRARY, GlobeViewComponent, type GlobeLibrary, type HopFocus } from './globe-view';
import { KEEPS_POPUP } from '../trace/selection';
import type { GlobeArc, GlobeLabel, GlobeMarker } from './globe-route';

type Call = [method: string, args: unknown[]];

/** Stands in for globe.gl, which needs WebGL: records every chained call it receives. */
class FakeGlobe {
  static readonly instances: FakeGlobe[] = [];
  readonly calls: Call[] = [];
  pov = { lat: 10, lng: 20, altitude: 2 };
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

const libraryOf = (): GlobeLibrary => ({
  Globe: function Globe(element: HTMLElement) {
    return new FakeGlobe(element).instance;
  } as unknown as GlobeLibrary['Globe'],
  land: LAND,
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function renderGlobe(
  inputs: { markers?: GlobeMarker[]; arcs?: GlobeArc[]; labels?: GlobeLabel[]; focusedHopId?: HopFocus | null } = {},
  load: () => Promise<GlobeLibrary> = () => Promise.resolve(libraryOf()),
) {
  FakeGlobe.instances.length = 0;
  const markerClick = vi.fn<(marker: GlobeMarker) => void>();
  const markerHover = vi.fn<(marker: GlobeMarker | null) => void>();
  const loadFailure = vi.fn<() => void>();
  const view = await render(GlobeViewComponent, {
    inputs: { markers: [ORIGIN, HOP], arcs: [GAP], labels: [LABEL], focusedHopId: null, ...inputs },
    on: { markerClick, markerHover, loadFailure },
    providers: [{ provide: GLOBE_LIBRARY, useValue: load }],
  });
  await settle();
  view.detectChanges();
  return { ...view, markerClick, markerHover, loadFailure, globe: () => FakeGlobe.instances[0] };
}

/** The HTML element globe.gl would place for the datum at `index` of `htmlElementsData`. */
function htmlElementAt(globe: FakeGlobe, index: number): HTMLElement {
  const [data] = globe.last('htmlElementsData') ?? [];
  const [toElement] = globe.last('htmlElement') ?? [];
  if (!Array.isArray(data) || typeof toElement !== 'function') throw new Error('No HTML elements given to the globe');
  return (toElement as (datum: unknown) => HTMLElement)(data[index]);
}

/** Renders the globe with a popup given to it, as the page does. */
async function renderWithPopup(markers: GlobeMarker[]) {
  FakeGlobe.instances.length = 0;
  const view = await render(
    `<app-globe-view [markers]="markers" [arcs]="[]" [labels]="[]"><p>Popup of Hop 4</p></app-globe-view>`,
    {
      imports: [GlobeViewComponent],
      componentProperties: { markers },
      providers: [{ provide: GLOBE_LIBRARY, useValue: () => Promise.resolve(libraryOf()) }],
    },
  );
  await settle();
  view.detectChanges();
  const globe = FakeGlobe.instances[0];
  if (!globe) throw new Error('no globe');
  return { ...view, globe };
}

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

  it('shows no popup while no marker is selected: a Hop with no marker has its popup in the hop list', async () => {
    const { globe, container } = await renderWithPopup([ORIGIN, HOP]);

    expect(globe.last('htmlElementsData')?.[0]).toHaveLength(2);
    expect(container.querySelector<HTMLElement>('.globe-popup')?.hidden).toBe(true);
  });

  it('hides the popup again when its Hop no longer has a marker', async () => {
    const { globe, container, rerender, detectChanges } = await renderWithPopup([ORIGIN, { ...HOP, selected: true }]);
    expect(htmlElementAt(globe, 2).querySelector<HTMLElement>('.globe-popup')?.hidden).toBe(false);

    await rerender({ componentProperties: { markers: [ORIGIN, HOP] } });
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

  describe('reveal (#43)', () => {
    /** jsdom has neither scrollIntoView nor matchMedia: give them for these tests only. */
    function stubBrowser({ reducedMotion }: { reducedMotion: boolean }) {
      const scrolled = vi.fn<(options?: ScrollIntoViewOptions) => void>();
      Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrolled, configurable: true });
      const matchMedia = vi.fn((query: string) => ({
        matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
      }));
      Object.defineProperty(window, 'matchMedia', { value: matchMedia, configurable: true });
      return scrolled;
    }

    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      Reflect.deleteProperty(window, 'matchMedia');
    });

    it('scrolls the globe into view smoothly, by as little as it takes, leaving focus where it is', async () => {
      const scrolled = stubBrowser({ reducedMotion: false });
      const { fixture } = await renderGlobe();
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      outside.focus();

      fixture.componentInstance.reveal();

      expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', behavior: 'smooth' });
      expect(scrolled.mock.contexts[0]).toBe(fixture.nativeElement);
      expect(document.activeElement).toBe(outside);
      outside.remove();
    });

    it('scrolls at once when the Viewer prefers reduced motion', async () => {
      const scrolled = stubBrowser({ reducedMotion: true });
      const { fixture } = await renderGlobe();

      fixture.componentInstance.reveal();

      expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', behavior: 'auto' });
    });
  });

  it('tears the globe down when it is removed', async () => {
    const { globe, fixture } = await renderGlobe();

    fixture.destroy();

    expect(globe()?.called('_destructor')).toBe(true);
  });
});
