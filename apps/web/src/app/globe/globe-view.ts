import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  type Signal,
  ViewEncapsulation,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { type CountryCode, type CountryGeometry, type CountryShape, type GeoPoint, naturalEarthCountries } from '@voyager/contracts';
import type { GlobeInstance } from 'globe.gl';
import { z } from 'zod';
import { KEEPS_POPUP } from '../trace/selection';
import { hopPoint, popupPoint, shadeCountries, type PopupPoint } from './country-shading';
import type { GlobeArc, GlobeCountry, GlobeLabel, GlobeMarker } from './globe-route';
import { MAX_ALTITUDE, framePoints, isBehindGlobe } from './framing';
import { RenderOnDemand } from './render-on-demand';
import { ARC_ALTITUDE_AUTO_SCALE, type PacketPoint } from './replay';
import { REPLAY_HINT } from '../panels/replay-controls';
import type { ViewerMarker } from '../viewer/viewer-location';

/**
 * A request to point the camera at a Hop (by TTL position). Each request is a new object, so asking
 * again for the same Hop turns the camera back to it (FR-14).
 */
export interface HopFocus {
  readonly hopId: number;
}

/** globe.gl's constructor and the land it draws, loaded together on demand. */
export interface GlobeLibrary {
  Globe: new (element: HTMLElement) => GlobeInstance;
  /** Natural Earth 110m land, as GeoJSON features. */
  land: object[];
  /** Natural Earth 110m countries, loaded only once a country is to be shaded: the file is large. */
  countries: () => Promise<CountryShape[]>;
}

/** The self-hosted Natural Earth 110m land and countries (public domain; see public/geo/README.md). */
const LAND_URL = 'geo/ne_110m_land.geojson';
const COUNTRIES_URL = 'geo/ne_110m_admin_0_countries.geojson';

const LandFile = z.object({ features: z.array(z.looseObject({ type: z.literal('Feature') })) });

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function loadCountries(): Promise<CountryShape[]> {
  return naturalEarthCountries(await fetchJson(COUNTRIES_URL));
}

/**
 * Loads globe.gl (and three.js with it) with a dynamic `import()`, so it sits in its own chunk
 * outside the initial bundle, alongside the land polygons.
 */
async function loadGlobeLibrary(): Promise<GlobeLibrary> {
  const [library, land] = await Promise.all([import('globe.gl'), fetchJson(LAND_URL)]);
  return { Globe: library.default, land: LandFile.parse(land).features, countries: loadCountries };
}

/** How the wrapper gets globe.gl. Tests provide a fake, as globe.gl needs WebGL. */
export const GLOBE_LIBRARY = new InjectionToken<() => Promise<GlobeLibrary>>('GLOBE_LIBRARY', {
  providedIn: 'root',
  factory: () => loadGlobeLibrary,
});

/**
 * One HTML element on the globe, at its point: a marker, the "N hops not shown" label of a dashed
 * arc, the anchor of the popup at the selected marker, or the Replay's packet, the one element above
 * the ground. globe.gl keeps an element for as long as it
 * is given the same datum, and makes a new one for a new datum, so each is kept by key and updated in
 * place: a marker under the pointer is never replaced when its highlight changes.
 */
interface GlobeElement {
  /** Its altitude is 0, on the ground, for all but the packet. */
  point: PacketPoint;
  readonly element: HTMLElement;
}

/**
 * A shaded country as globe.gl draws it: the geometry of its shape, and the country as last given.
 * Kept by id and updated in place, so globe.gl keeps its mesh when only the highlight changes.
 */
interface ShadedPolygon {
  geometry: CountryGeometry;
  country: GlobeCountry;
}

/** The land is GeoJSON features, which have no `country`; a shaded country is one of these. */
function isShaded(polygon: object): polygon is ShadedPolygon {
  return 'country' in polygon;
}

/** What the view uses of globe.gl's camera controls (three.js's OrbitControls). */
interface CameraControls {
  addEventListener(type: 'change', listener: () => void): void;
}

/** The parts of three.js's material for the globe's sphere that the ocean sets. */
interface OceanMaterial {
  color: { set(colour: string): unknown };
  specular: { set(colour: string): unknown };
  shininess: number;
}

/** A shaded country's list of Hops, open where the Viewer clicked it. */
interface OpenCountry {
  id: string;
  point: GeoPoint;
}

/** globe.gl hands each accessor back one of the objects it was given, typed only as `object`. */
const ofArc =
  <T>(read: (arc: GlobeArc) => T) =>
  (arc: object): T =>
    read(arc as GlobeArc);
const ofElement =
  <T>(read: (element: GlobeElement) => T) =>
  (element: object): T =>
    read(element as GlobeElement);

/** No Replay, so no packet. */
const NO_PACKET: Signal<PacketPoint | null> = signal(null).asReadonly();

const ZOOM_STEP = 0.7;
const MIN_ALTITUDE = 0.3;
const CAMERA_MS = 600;
/**
 * How long the globe renders after each change (#77): new data, for three-globe's transitions
 * (a second by default); a camera move, for its tween and a frame after; the pointer, for the hover check globe.gl
 * makes every 50 ms and the damped drift of a drag or a wheel turn, which wakes it again as it goes.
 */
const DATA_RENDER_MS = 1100;
const CAMERA_SETTLE_MS = 100;
const POINTER_RENDER_MS = 300;
/** How long the globe's box must hold its size before the globe is resized to it (#77). */
const RESIZE_SETTLE_MS = 150;
/**
 * How close the camera comes to frame a ready Route (#68): a region with the Earth's curve in view, so a Route in one city still
 * shows where it is on the Earth rather than streets nobody can read off a globe.
 */
const ROUTE_MIN_ALTITUDE = 1.2;
const ARC_RGB = '255, 170, 80';
const ARC_COLOUR = `rgba(${ARC_RGB}, 0.9)`;
const FAINT_ARC_COLOUR = `rgba(${ARC_RGB}, 0.35)`;
/** The space's colour, which the markers' edges and the gap labels are cut from. The stylesheet reads it as `--globe-background`. */
const BACKGROUND_COLOUR = '#0b1020';
/** The canvas itself is clear, so the page's space (and its stars, FR-45) shows around the globe. */
const CLEAR = 'rgba(0, 0, 0, 0)';
const LAND_COLOUR = '#24483f';
/** The ocean: a tone just above space, so the globe reads as a body, not a hole in the sky (#68). */
const OCEAN_COLOUR = '#131c36';
const LAND_ALTITUDE = 0.004;
/**
 * A shaded country sits just above the land, in the arcs' colour, shaded faintly (#45): a
 * see-through cap and a faint outline, so it reads as "somewhere in here", not as a place.
 */
const COUNTRY_ALTITUDE = 0.007;
const COUNTRY_COLOUR = `rgba(${ARC_RGB}, 0.2)`;
const HIGHLIGHTED_COUNTRY_COLOUR = `rgba(${ARC_RGB}, 0.4)`;
const FAINT_COUNTRY_COLOUR = `rgba(${ARC_RGB}, 0.1)`;
const COUNTRY_OUTLINE_COLOUR = `rgba(${ARC_RGB}, 0.35)`;
const LAND_OUTLINE_COLOUR = '#4f7d70';

function countryColour({ highlighted, selected, faint }: GlobeCountry): string {
  if (highlighted || selected) return HIGHLIGHTED_COUNTRY_COLOUR;
  return faint ? FAINT_COUNTRY_COLOUR : COUNTRY_COLOUR;
}

/** Text for globe.gl's tooltips, which it sets as HTML. */
function asHtml(text: string): string {
  const element = document.createElement('span');
  element.textContent = text;
  return element.innerHTML;
}

/**
 * The globe (FR-15, FR-16, FR-18): a thin adapter over globe.gl (ADR-0001). It draws the markers,
 * arcs and shaded countries it is given and reports clicks and hovers; the mapping from the Trace is
 * done in `toGlobeRoute`. The popup it is given as content is attached to the selected marker, or to
 * the shaded country of the selected Hop, so it turns with the globe (FR-17). With neither it is
 * hidden: a Hop with no marker and no shaded country has its popup at its chip in the Hop strip
 * (#72), never at a guessed place on the globe. A click on a shaded country opens a list of its Hops there (#45).
 */
@Component({
  selector: 'app-globe-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The markers are created for globe.gl outside the template, so their styles can't be scoped.
  encapsulation: ViewEncapsulation.None,
  host: {
    '[style.--globe-background]': 'BACKGROUND_COLOUR',
    '(document:keydown.escape)': 'closeCountryList()',
    '(document:mousedown)': 'onDocumentMouseDown($event)',
  },
  template: `
    <div #view class="globe-view">
      <div #canvas class="globe-canvas"></div>
      <!-- #77: placed by the view, not globe.gl, so a Replay frame doesn't make the scene draw again. -->
      @if (hasPacket()) {
        <span #packetDot class="globe-packet" aria-hidden="true"></span>
      }
      <div #popup class="globe-popup" hidden><ng-content /></div>
      <div #countryList class="globe-country-list" hidden>
        @if (openShadedCountry(); as country) {
          <div class="globe-country-list-box" role="dialog" [attr.aria-label]="country.label">
            <p>{{ country.label }}</p>
            <ul>
              @for (hop of country.hops; track hop.index) {
                <li>
                  <button type="button" data-keeps-popup (click)="pickHop(hop.index)">{{ hop.label }}</button>
                </li>
              }
            </ul>
          </div>
        }
      </div>
      <div class="globe-zoom">
        <button type="button" aria-label="Zoom in" (click)="zoom(ZOOM_STEP)">+</button>
        <button type="button" aria-label="Zoom out" (click)="zoom(1 / ZOOM_STEP)">−</button>
      </div>
      @if (loadFailed()) {
        <p class="globe-status" role="status">The globe could not be loaded. The Hops tab shows the whole Route.</p>
      }
    </div>
    <p class="globe-caption">
      Locations are approximate.
      <!-- #68: what a Replay is, beside the caption rather than under its controls; they describe play/pause with it. -->
      @if (replaying()) {
        <span class="globe-caption-hint" aria-hidden="true">{{ REPLAY_HINT }}</span>
      }
    </p>
  `,
  styleUrl: './globe-view.css',
})
export class GlobeViewComponent {
  readonly markers = input.required<readonly GlobeMarker[]>();
  readonly arcs = input.required<readonly GlobeArc[]>();
  /** The "N hops not shown" labels of the dashed arcs. */
  readonly labels = input.required<readonly GlobeLabel[]>();
  /** The countries of country-only Hops, shaded when they have a shape (#45). */
  readonly countries = input.required<readonly GlobeCountry[]>();
  /** The Hop the camera points at: each new request turns it there, even to the same Hop. */
  readonly focusedHopId = input<HopFocus | null>(null);
  /**
   * Where the Replay's packet is, on its arc (FR-19); `null` when there is no Replay. Given as a
   * signal, read here only, so a frame of the Replay moves the packet without the page that hands it
   * over being checked again (#68).
   */
  readonly packet = input<Signal<PacketPoint | null>>(NO_PACKET);
  /** The Trace is ready: the camera frames its whole Route once (#68). */
  readonly routeReady = input(false);
  /** There is a Replay, so the caption says what it is (#68). */
  readonly replaying = input(false);
  /** The Viewer Location's marker: apart from the Route, joined to nothing (FR-15); `null` without a point. */
  readonly viewer = input<ViewerMarker | null>(null);
  readonly markerClick = output<GlobeMarker>();
  readonly markerHover = output<GlobeMarker | null>();
  /** A Hop picked from a shaded country's list, to open its popup (FR-17). */
  readonly countryHopPick = output<number>();
  /** The country shapes have loaded: these countries can be shaded, and their Hops' popups open there. */
  readonly countryShapesLoad = output<ReadonlySet<CountryCode>>();
  /** globe.gl could not be loaded: the page then shows every popup at its chip in the Hop strip (FR-27, #72). */
  readonly loadFailure = output();

  protected readonly ZOOM_STEP = ZOOM_STEP;
  protected readonly REPLAY_HINT = REPLAY_HINT;
  protected readonly BACKGROUND_COLOUR = BACKGROUND_COLOUR;
  protected readonly loadFailed = signal(false);
  private readonly globe = signal<GlobeInstance | null>(null);
  private readonly library = signal<GlobeLibrary | null>(null);
  /** The country shapes by code, once loaded; none until then, or if they could not be. */
  private readonly shapes = signal<ReadonlyMap<CountryCode, CountryShape>>(new Map());
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly view = viewChild.required<ElementRef<HTMLElement>>('view');
  private readonly popup = viewChild.required<ElementRef<HTMLElement>>('popup');
  private readonly countryList = viewChild.required<ElementRef<HTMLElement>>('countryList');
  private readonly packetDot = viewChild<ElementRef<HTMLElement>>('packetDot');
  protected readonly hasPacket = computed(() => this.packet()() !== null);
  /** globe.gl's render loop, run only while something on the globe changes (#77). */
  private renders: RenderOnDemand | null = null;
  /** The HTML elements on the globe, by key, so each is made once and then updated. */
  private readonly placed = new Map<string, GlobeElement>();
  /** The markers as last given, by id, so a marker's events report it as it is now. */
  private readonly markerById = new Map<string, GlobeMarker>();
  /** The shaded countries as drawn, by id, kept so globe.gl keeps their meshes. */
  private readonly polygonById = new Map<string, ShadedPolygon>();
  /** Where each country was last clicked: its Hops' popups open there. */
  private readonly clickedAt = new Map<string, GeoPoint>();
  /** The shaded country whose list of Hops is open, and where. */
  private readonly openCountry = signal<OpenCountry | null>(null);

  /** The countries that are shaded: those given that have a shape at 110m. */
  private readonly shaded = computed(() => shadeCountries(this.countries(), this.shapes()));

  /** The shaded country whose list is open, as now given. */
  protected readonly openShadedCountry = computed(() => {
    const open = this.openCountry();
    return open === null ? null : (this.shaded().find(({ country }) => country.id === open.id)?.country ?? null);
  });

  constructor() {
    const load = inject(GLOBE_LIBRARY);
    let destroyed = false;
    let resizeObserver: ResizeObserver | null = null;
    inject(DestroyRef).onDestroy(() => {
      destroyed = true;
      resizeObserver?.disconnect();
      this.renders?.stop();
      this.globe()?._destructor();
    });

    afterNextRender(() => {
      load().then(
        (library) => {
          if (destroyed) return;
          const element = this.canvas().nativeElement;
          this.library.set(library);
          const globe = this.create(library, element);
          this.renders = new RenderOnDemand(globe, DATA_RENDER_MS, () => {
            this.placePacket();
          });
          // The camera drifts on after a drag or a wheel turn: each step of it wakes the loop again.
          // three.js's types are not installed: the one method used of its controls is typed here.
          (globe.controls() as unknown as CameraControls).addEventListener('change', () => this.renders?.wake(POINTER_RENDER_MS));
          // The pointer over the globe: globe.gl finds what is under it, for hover and clicks, as it renders.
          for (const type of ['pointermove', 'pointerdown', 'wheel']) {
            element.addEventListener(type, () => this.renders?.wake(POINTER_RENDER_MS), { passive: true });
          }
          this.globe.set(globe);
          if (typeof ResizeObserver !== 'undefined') {
            // Resized once the box holds still (#77): dragging the phone's sheet changes it on every
            // step, and each new size would draw the whole scene again. Meanwhile the canvas keeps its
            // size, clipped by the stage.
            let settle: ReturnType<typeof setTimeout> | undefined;
            resizeObserver = new ResizeObserver(() => {
              clearTimeout(settle);
              settle = setTimeout(() => {
                if (destroyed) return;
                this.globe()?.width(element.clientWidth).height(element.clientHeight);
                this.renders?.wake(CAMERA_SETTLE_MS);
              }, RESIZE_SETTLE_MS);
            });
            resizeObserver.observe(element);
          }
        },
        (error: unknown) => {
          console.error('The globe could not be loaded', error);
          this.loadFailed.set(true);
          this.loadFailure.emit();
        },
      );
    });

    // The country shapes are large: they are loaded once, when the first country is to be shaded.
    let shapesRequested = false;
    effect(() => {
      const library = this.library();
      if (library === null || shapesRequested || this.countries().length === 0) return;
      shapesRequested = true;
      library.countries().then(
        (shapes) => {
          if (destroyed) return;
          const byCountry = new Map(shapes.map((shape) => [shape.country, shape]));
          this.shapes.set(byCountry);
          this.countryShapesLoad.emit(new Set(byCountry.keys()));
        },
        // The markers and arcs are drawn without them, and the hop list has every Hop.
        (error: unknown) => {
          console.error('The country shapes could not be loaded', error);
        },
      );
    });

    effect(() => {
      const globe = this.globe();
      const library = this.library();
      if (globe === null || library === null) return;
      globe.polygonsData([...library.land, ...this.shadedPolygons()]);
      this.renders?.wakeForNewData(DATA_RENDER_MS);
    });

    // The elements on the globe change only with the Route, the popup and the Viewer Location, never
    // with a Replay frame: the packet is placed apart from them (#68, #77).
    effect(() => {
      const globe = this.globe();
      if (globe === null) return;
      const anchor = popupPoint(this.markers(), this.shaded(), this.clickedAt);
      const open = this.openShadedCountry() === null ? null : this.openCountry();
      const viewer = this.viewer();
      const elements = [
        ...(viewer === null ? [] : [this.viewerElement(viewer)]),
        ...this.markers().map((marker) => this.markerElement(marker)),
        ...this.labels().map((gap) => this.gapLabel(gap)),
        ...(anchor === null ? [] : [this.popupAnchor(anchor)]),
        ...(open === null ? [] : [this.countryListAnchor(open)]),
      ];
      if (anchor === null) this.park(this.popup().nativeElement);
      if (open === null) this.park(this.countryList().nativeElement);
      for (const [key, placed] of this.placed) if (!elements.includes(placed)) this.placed.delete(key);
      globe.htmlElementsData(elements);
      this.renders?.wakeForNewData(DATA_RENDER_MS);
    });

    // The Replay's packet moves every frame: only its own place on screen changes (#77).
    effect(() => {
      this.packet()();
      this.packetDot();
      if (this.globe() !== null) this.placePacket();
    });

    // Apart from the elements, as globe.gl rebuilds the arcs it is given.
    effect(() => {
      const globe = this.globe();
      if (globe === null) return;
      globe.arcsData([...this.arcs()]);
      this.renders?.wakeForNewData(DATA_RENDER_MS);
    });

    // A new Route starts out of sight as often as not: turn to its first marker once it appears.
    let showingRoute = false;
    effect(() => {
      const globe = this.globe();
      const [first] = this.markers();
      if (globe === null) return;
      if (first !== undefined && !showingRoute) this.turn(globe, { lat: first.lat, lng: first.lng });
      showingRoute = first !== undefined;
    });

    // A ready Route is framed whole, once: aimed at its middle, as close as it fits (#68).
    let framedRoute = false;
    effect(() => {
      const globe = this.globe();
      const ready = this.routeReady();
      if (globe === null) return;
      if (!ready) {
        framedRoute = false;
        return;
      }
      const route = untracked(() => this.markers()).map(({ lat, lng }) => ({ lat, lng }));
      if (framedRoute || route.length === 0) return;
      framedRoute = true;
      this.turn(globe, framePoints(route, ROUTE_MIN_ALTITUDE));
    });

    // The Viewer asked to see where they are: once it is found, turn there, or, with a Route drawn,
    // frame the Route and it together, so the Route is never pushed out of view (#26).
    let showingViewer = false;
    effect(() => {
      const globe = this.globe();
      const viewer = this.viewer();
      if (globe === null) return;
      if (viewer !== null && !showingViewer) {
        const route = untracked(() => this.markers()).map(({ lat, lng }) => ({ lat, lng }));
        this.turn(globe, route.length === 0 ? viewer.point : framePoints([...route, viewer.point], globe.pointOfView().altitude));
      }
      showingViewer = viewer !== null;
    });

    // Only a new focus request moves the camera: Hops that arrive later must not pull it back.
    effect(() => {
      const globe = this.globe();
      const hopId = this.focusedHopId()?.hopId;
      if (globe === null || hopId === undefined) return;
      const point = untracked(() => hopPoint(hopId, this.markers(), this.shaded(), this.clickedAt));
      if (point !== null) this.turn(globe, { lat: point.lat, lng: point.lng });
    });
  }

  /** Multiplies the camera altitude by `factor`: below 1 zooms in (FR-16). */
  protected zoom(factor: number): void {
    const globe = this.globe();
    if (globe === null) return;
    const altitude = Math.min(Math.max(globe.pointOfView().altitude * factor, MIN_ALTITUDE), MAX_ALTITUDE);
    this.turn(globe, { altitude }, CAMERA_MS / 2);
  }

  /** Moves the camera over `ms`, rendering while it moves. */
  private turn(globe: GlobeInstance, view: Partial<GeoPoint & { altitude: number }>, ms = CAMERA_MS): void {
    globe.pointOfView(view, ms);
    this.renders?.wake(ms + CAMERA_SETTLE_MS);
  }

  /**
   * Puts the packet where its point is on screen, or hides it while the globe is in the way, as
   * globe.gl hides its markers: on each Replay frame, and on each frame the camera moves (#77).
   */
  private placePacket(): void {
    const globe = this.globe();
    const dot = this.packetDot()?.nativeElement;
    const packet = untracked(() => this.packet()());
    if (globe === null || dot === undefined || packet === null) return;
    const hidden = isBehindGlobe(packet, globe.pointOfView());
    if (dot.hidden !== hidden) dot.hidden = hidden;
    if (hidden) return;
    const { x, y } = globe.getScreenCoords(packet.lat, packet.lng, packet.altitude);
    dot.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  }

  /** A Hop picked from a country's list: its popup opens where the country was clicked. */
  protected pickHop(hopIndex: number): void {
    const open = this.openCountry();
    if (open !== null) this.clickedAt.set(open.id, open.point);
    this.closeCountryList();
    this.countryHopPick.emit(hopIndex);
  }

  protected closeCountryList(): void {
    this.openCountry.set(null);
  }

  /** A press outside the open list closes it; a click on a country opens a new one after it. */
  protected onDocumentMouseDown(event: MouseEvent): void {
    if (event.target instanceof Node && this.countryList().nativeElement.contains(event.target)) return;
    this.closeCountryList();
  }

  private create({ Globe }: GlobeLibrary, element: HTMLElement): GlobeInstance {
    const globe = new Globe(element);
    // three.js's Phong material: the ocean's colour, and no white highlight on it (#68).
    const ocean = globe.globeMaterial() as unknown as OceanMaterial;
    ocean.color.set(OCEAN_COLOUR);
    ocean.specular.set('#000000');
    ocean.shininess = 0;
    return globe
      .width(element.clientWidth)
      .height(element.clientHeight)
      .backgroundColor(CLEAR)
      .polygonCapColor((polygon: object) => (isShaded(polygon) ? countryColour(polygon.country) : LAND_COLOUR))
      .polygonSideColor(() => 'rgba(0, 0, 0, 0)')
      .polygonStrokeColor((polygon: object) => (isShaded(polygon) ? COUNTRY_OUTLINE_COLOUR : LAND_OUTLINE_COLOUR))
      .polygonAltitude((polygon: object) => (isShaded(polygon) ? COUNTRY_ALTITUDE : LAND_ALTITUDE))
      .polygonLabel((polygon: object) => (isShaded(polygon) ? asHtml(polygon.country.label) : ''))
      .onPolygonClick((polygon: object, _event: MouseEvent, { lat, lng }: GeoPoint) => {
        this.openCountry.set(isShaded(polygon) ? { id: polygon.country.id, point: { lat, lng } } : null);
      })
      .htmlLat(ofElement((placed) => placed.point.lat))
      .htmlLng(ofElement((placed) => placed.point.lng))
      .htmlAltitude(ofElement((placed) => placed.point.altitude))
      .htmlElement(ofElement((placed) => placed.element))
      // Elements go straight to their points: a tween would trail a marker behind a camera turn.
      .htmlTransitionDuration(0)
      .arcAltitudeAutoScale(ARC_ALTITUDE_AUTO_SCALE)
      .arcStartLat(ofArc((arc) => arc.startLat))
      .arcStartLng(ofArc((arc) => arc.startLng))
      .arcEndLat(ofArc((arc) => arc.endLat))
      .arcEndLng(ofArc((arc) => arc.endLng))
      .arcColor(ofArc((arc) => (arc.faint ? FAINT_ARC_COLOUR : ARC_COLOUR)))
      .arcDashLength(ofArc((arc) => (arc.dashed ? 0.03 : 1)))
      .arcDashGap(ofArc((arc) => (arc.dashed ? 0.02 : 0)))
      .arcStroke(0.4)
      .arcLabel(ofArc((arc) => arc.label ?? ''));
  }

  /** The shaded countries for globe.gl, the same object for a country each time its shape is. */
  private shadedPolygons(): ShadedPolygon[] {
    const polygons = this.shaded().map(({ country, shape }) => {
      let polygon = this.polygonById.get(country.id);
      if (polygon === undefined || polygon.geometry !== shape.geometry) {
        polygon = { geometry: shape.geometry, country };
        this.polygonById.set(country.id, polygon);
      }
      polygon.country = country;
      return polygon;
    });
    for (const [id, polygon] of this.polygonById) if (!polygons.includes(polygon)) this.polygonById.delete(id);
    return polygons;
  }

  /** Takes an element back out of globe.gl's hands, hidden, until it is needed again. */
  private park(element: HTMLElement): void {
    element.hidden = true;
    this.view().nativeElement.appendChild(element);
  }

  /** The element kept under `key`, made by `make` the first time, moved to `at`: on the ground, or above it. */
  private place(key: string, at: GeoPoint | PacketPoint, make: () => HTMLElement): GlobeElement {
    const point: PacketPoint = { altitude: 0, ...at };
    let placed = this.placed.get(key);
    if (placed === undefined) {
      placed = { point, element: make() };
      this.placed.set(key, placed);
    }
    placed.point = point;
    return placed;
  }

  /** The Replay's packet: decoration, as the hop list carries the same Route (NFR-4). */
  /**
   * The Viewer Location: not a Hop marker, so it can't be clicked, selected or replayed. Its label
   * says it is not where the Trace starts (FR-15, ADR-0003).
   */
  private viewerElement({ point, label }: ViewerMarker): GlobeElement {
    const placed = this.place('viewer', point, () => {
      const element = document.createElement('span');
      element.className = 'globe-viewer';
      element.setAttribute('role', 'img');
      return element;
    });
    placed.element.setAttribute('aria-label', label);
    placed.element.title = label;
    return placed;
  }

  /** An anchor at a point on the globe holding `content`, so it turns with the globe. */
  private anchor(key: string, point: GeoPoint, content: HTMLElement): GlobeElement {
    const placed = this.place(key, point, () => {
      const anchor = document.createElement('div');
      anchor.className = 'globe-popup-anchor';
      return anchor;
    });
    content.hidden = false;
    if (content.parentElement !== placed.element) placed.element.appendChild(content);
    return placed;
  }

  /** The anchor holding the popup, at the selected marker or country (FR-17). */
  private popupAnchor({ key, point }: PopupPoint): GlobeElement {
    return this.anchor(`popup:${key}`, point, this.popup().nativeElement);
  }

  /** The anchor holding a country's list of Hops, where it was clicked. */
  private countryListAnchor({ id, point }: OpenCountry): GlobeElement {
    return this.anchor(`list:${id}`, point, this.countryList().nativeElement);
  }

  private gapLabel(gap: GlobeLabel): GlobeElement {
    const placed = this.place(`gap:${gap.id}`, { lat: gap.lat, lng: gap.lng }, () => document.createElement('span'));
    const label = placed.element;
    label.className = 'globe-gap-label';
    label.classList.toggle('globe-gap-label--faint', gap.faint);
    label.textContent = gap.text;
    return placed;
  }

  private markerElement(marker: GlobeMarker): GlobeElement {
    this.markerById.set(marker.id, marker);
    const placed = this.place(`marker:${marker.id}`, { lat: marker.lat, lng: marker.lng }, () => this.createMarker(marker.id));
    const element = placed.element;
    element.className = `globe-marker globe-marker--${marker.kind}`;
    element.classList.toggle('globe-marker--faint', marker.faint);
    element.classList.toggle('globe-marker--highlighted', marker.highlighted);
    element.style.setProperty('--marker-colour', marker.colour);
    element.setAttribute('aria-label', marker.label);
    element.title = marker.label;
    return placed;
  }

  /** A marker's button, reporting clicks and hovers as the marker with this id is now. */
  private createMarker(id: string): HTMLElement {
    const element = document.createElement('button');
    element.type = 'button';
    // The hop list is the keyboard path (#24), so the markers stay out of the tab order.
    element.tabIndex = -1;
    // A click on a marker picks its Hop, which switches the popup rather than closing it.
    element.setAttribute(KEEPS_POPUP, '');
    const emit = (to: { emit(marker: GlobeMarker): void }) => {
      const marker = this.markerById.get(id);
      if (marker !== undefined) to.emit(marker);
    };
    element.addEventListener('click', () => {
      emit(this.markerClick);
    });
    element.addEventListener('mouseenter', () => {
      emit(this.markerHover);
    });
    element.addEventListener('mouseleave', () => {
      this.markerHover.emit(null);
    });
    return element;
  }
}
