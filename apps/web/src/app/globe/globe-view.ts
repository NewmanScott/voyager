import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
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
import type { GeoPoint } from '@voyager/contracts';
import type { GlobeInstance } from 'globe.gl';
import { z } from 'zod';
import { KEEPS_POPUP } from '../trace/selection';
import type { GlobeArc, GlobeCountry, GlobeLabel, GlobeMarker } from './globe-route';

/**
 * A request to point the camera at a Hop (by TTL position). Each request is a new object, so asking
 * again for the same Hop turns the camera back to it (FR-14).
 */
export interface HopFocus {
  readonly hopId: number;
}

/** A country's shape, to shade it (#45). */
export interface CountryShape {
  /** ISO 3166-1 alpha-2, from Natural Earth's `ISO_A2_EH`. */
  country: string;
  /** Where Natural Earth puts the country's label: always inside it. */
  labelPoint: GeoPoint;
  /** Its GeoJSON Polygon or MultiPolygon. */
  geometry: object;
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
const CountriesFile = z.object({
  features: z.array(
    z.object({
      // In 110m, ISO_A2 is -99 for France and Norway: only ISO_A2_EH has their codes.
      properties: z.object({ ISO_A2_EH: z.string(), LABEL_X: z.number(), LABEL_Y: z.number() }),
      geometry: z.looseObject({ type: z.enum(['Polygon', 'MultiPolygon']) }),
    }),
  ),
});
/** Natural Earth's code for a place with no ISO code, such as N. Cyprus: never a Hop's country. */
const NO_ISO_CODE = '-99';

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function loadCountries(): Promise<CountryShape[]> {
  const { features } = CountriesFile.parse(await fetchJson(COUNTRIES_URL));
  return features
    .filter(({ properties }) => properties.ISO_A2_EH !== NO_ISO_CODE)
    .map(({ properties, geometry }) => ({
      country: properties.ISO_A2_EH,
      labelPoint: { lat: properties.LABEL_Y, lng: properties.LABEL_X },
      geometry,
    }));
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
 * arc, or the anchor of the popup at the selected marker. globe.gl keeps an element for as long as it
 * is given the same datum, and makes a new one for a new datum, so each is kept by key and updated in
 * place: a marker under the pointer is never replaced when its highlight changes.
 */
interface GlobeElement {
  lat: number;
  lng: number;
  readonly element: HTMLElement;
}

/**
 * A shaded country as globe.gl draws it: its shape, and the country as last given. Kept by id and
 * updated in place, so globe.gl keeps its mesh when only the highlight changes.
 */
interface ShadedPolygon {
  geometry: object;
  shape: CountryShape;
  shade: GlobeCountry;
}

/** The land is GeoJSON features; a shaded country is one of these. */
function isShaded(polygon: object): polygon is ShadedPolygon {
  return 'shade' in polygon;
}

/** A shaded country's list of Hops, open where the Viewer clicked it. */
interface OpenCountry {
  id: string;
  lat: number;
  lng: number;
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

const ZOOM_STEP = 0.7;
const MIN_ALTITUDE = 0.3;
const MAX_ALTITUDE = 5;
const CAMERA_MS = 600;
const ARC_RGB = '255, 170, 80';
const ARC_COLOUR = `rgba(${ARC_RGB}, 0.9)`;
const FAINT_ARC_COLOUR = `rgba(${ARC_RGB}, 0.35)`;
/** The space around the globe. The stylesheet reads it as `--globe-background`. */
const BACKGROUND_COLOUR = '#0b1020';
const LAND_COLOUR = '#24483f';
const LAND_ALTITUDE = 0.004;
/** A shaded country sits just above the land, in the arcs' colour, see-through. */
const COUNTRY_ALTITUDE = 0.007;
const COUNTRY_COLOUR = `rgba(${ARC_RGB}, 0.45)`;
const HIGHLIGHTED_COUNTRY_COLOUR = `rgba(${ARC_RGB}, 0.7)`;
const FAINT_COUNTRY_COLOUR = `rgba(${ARC_RGB}, 0.2)`;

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
 * hidden: a Hop with no marker and no shaded country has its popup in the hop list, never at a guessed
 * place on the globe. A click on a shaded country opens a list of its Hops there (#45).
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
      <div #popup class="globe-popup" hidden><ng-content /></div>
      <div #countryList class="globe-country-list" hidden>
        @if (openCountryShade(); as country) {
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
        <p class="globe-status" role="status">The globe could not be loaded. The hop list below shows the whole Route.</p>
      }
    </div>
    <p class="globe-caption">Locations are approximate.</p>
  `,
  styleUrl: './globe-view.css',
})
export class GlobeViewComponent {
  readonly markers = input.required<readonly GlobeMarker[]>();
  readonly arcs = input.required<readonly GlobeArc[]>();
  /** The "N hops not shown" labels of the dashed arcs. */
  readonly labels = input.required<readonly GlobeLabel[]>();
  /** The countries of country-only Hops, shaded when they have a shape (#45). */
  readonly countries = input<readonly GlobeCountry[]>([]);
  /** The Hop the camera points at: each new request turns it there, even to the same Hop. */
  readonly focusedHopId = input<HopFocus | null>(null);
  readonly markerClick = output<GlobeMarker>();
  readonly markerHover = output<GlobeMarker | null>();
  /** A Hop picked from a shaded country's list, to open its popup (FR-17). */
  readonly countryHopPick = output<number>();
  /** globe.gl could not be loaded: the page then shows every popup in the hop list (FR-27). */
  readonly loadFailure = output();

  protected readonly ZOOM_STEP = ZOOM_STEP;
  protected readonly BACKGROUND_COLOUR = BACKGROUND_COLOUR;
  protected readonly loadFailed = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly globe = signal<GlobeInstance | null>(null);
  private readonly library = signal<GlobeLibrary | null>(null);
  /** The country shapes by code, once loaded; `null` until then, or if they could not be. */
  private readonly shapes = signal<ReadonlyMap<string, CountryShape> | null>(null);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly view = viewChild.required<ElementRef<HTMLElement>>('view');
  private readonly popup = viewChild.required<ElementRef<HTMLElement>>('popup');
  private readonly countryList = viewChild.required<ElementRef<HTMLElement>>('countryList');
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
  private readonly shaded = computed(() => {
    const shapes = this.shapes();
    return shapes === null ? [] : this.countries().flatMap((shade) => {
      const shape = shapes.get(shade.country);
      return shape === undefined ? [] : [{ shade, shape }];
    });
  });

  /** The codes of the countries shaded, so the page knows a Hop's popup can open at its country. */
  readonly shadedCountries = computed(() => new Set(this.shaded().map(({ shade }) => shade.country)));

  /** The country whose list is open, as now given. */
  protected readonly openCountryShade = computed(() => {
    const open = this.openCountry();
    return open === null ? null : (this.shaded().find(({ shade }) => shade.id === open.id)?.shade ?? null);
  });

  constructor() {
    const load = inject(GLOBE_LIBRARY);
    let destroyed = false;
    let resizeObserver: ResizeObserver | null = null;
    inject(DestroyRef).onDestroy(() => {
      destroyed = true;
      resizeObserver?.disconnect();
      this.globe()?._destructor();
    });

    afterNextRender(() => {
      load().then(
        (library) => {
          if (destroyed) return;
          const element = this.canvas().nativeElement;
          this.library.set(library);
          this.globe.set(this.create(library, element));
          if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(() => {
              this.globe()?.width(element.clientWidth).height(element.clientHeight);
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
          if (!destroyed) this.shapes.set(new Map(shapes.map((shape) => [shape.country, shape])));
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
    });

    effect(() => {
      const globe = this.globe();
      if (globe === null) return;
      const anchor = this.popupPoint();
      const open = this.openCountry();
      const elements = [
        ...this.markers().map((marker) => this.markerElement(marker)),
        ...this.labels().map((gap) => this.gapLabel(gap)),
        ...(anchor === null ? [] : [this.popupAnchor(anchor)]),
        ...(open === null || this.openCountryShade() === null ? [] : [this.countryListAnchor(open)]),
      ];
      for (const [key, placed] of this.placed) if (!elements.includes(placed)) this.placed.delete(key);
      if (anchor === null) this.park(this.popup().nativeElement);
      if (open === null || this.openCountryShade() === null) this.park(this.countryList().nativeElement);
      globe.htmlElementsData(elements).arcsData([...this.arcs()]);
    });

    // A new Route starts out of sight as often as not: turn to its first marker once it appears.
    let showingRoute = false;
    effect(() => {
      const globe = this.globe();
      const [first] = this.markers();
      if (globe === null) return;
      if (first !== undefined && !showingRoute) globe.pointOfView({ lat: first.lat, lng: first.lng }, CAMERA_MS);
      showingRoute = first !== undefined;
    });

    // Only a new focus request moves the camera: Hops that arrive later must not pull it back.
    effect(() => {
      const globe = this.globe();
      const hopId = this.focusedHopId()?.hopId;
      if (globe === null || hopId === undefined) return;
      const point = untracked(() => this.hopPoint(hopId));
      if (point !== null) globe.pointOfView({ lat: point.lat, lng: point.lng }, CAMERA_MS);
    });
  }

  /**
   * Scrolls the globe into view, by as little as it takes, so a popup opened from the hop list far
   * below can be seen (FR-14, #43). Smooth, unless the Viewer prefers reduced motion. Focus stays
   * where it is (NFR-4).
   */
  reveal(): void {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.host.nativeElement.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
  }

  /** Multiplies the camera altitude by `factor`: below 1 zooms in (FR-16). */
  protected zoom(factor: number): void {
    const globe = this.globe();
    if (globe === null) return;
    const altitude = Math.min(Math.max(globe.pointOfView().altitude * factor, MIN_ALTITUDE), MAX_ALTITUDE);
    globe.pointOfView({ altitude }, CAMERA_MS / 2);
  }

  /** A Hop picked from a country's list: its popup opens where the country was clicked. */
  protected pickHop(hopIndex: number): void {
    const open = this.openCountry();
    if (open !== null) this.clickedAt.set(open.id, { lat: open.lat, lng: open.lng });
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
    return new Globe(element)
      .width(element.clientWidth)
      .height(element.clientHeight)
      .backgroundColor(BACKGROUND_COLOUR)
      .polygonCapColor((polygon: object) => (isShaded(polygon) ? countryColour(polygon.shade) : LAND_COLOUR))
      .polygonSideColor(() => 'rgba(0, 0, 0, 0)')
      .polygonStrokeColor((polygon: object) => (isShaded(polygon) ? ARC_COLOUR : '#4f7d70'))
      .polygonAltitude((polygon: object) => (isShaded(polygon) ? COUNTRY_ALTITUDE : LAND_ALTITUDE))
      .polygonLabel((polygon: object) => (isShaded(polygon) ? asHtml(polygon.shade.label) : ''))
      .onPolygonClick((polygon: object, _event: MouseEvent, { lat, lng }: { lat: number; lng: number }) => {
        this.openCountry.set(isShaded(polygon) ? { id: polygon.shade.id, lat, lng } : null);
      })
      .htmlLat(ofElement((placed) => placed.lat))
      .htmlLng(ofElement((placed) => placed.lng))
      .htmlElement(ofElement((placed) => placed.element))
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

  /** The shaded countries for globe.gl, the same object for a country each time. */
  private shadedPolygons(): ShadedPolygon[] {
    const polygons = this.shaded().map(({ shade, shape }) => {
      let polygon = this.polygonById.get(shade.id);
      if (polygon === undefined || polygon.shape !== shape) {
        polygon = { geometry: shape.geometry, shape, shade };
        this.polygonById.set(shade.id, polygon);
      }
      polygon.shade = shade;
      return polygon;
    });
    for (const [id, polygon] of this.polygonById) if (!polygons.includes(polygon)) this.polygonById.delete(id);
    return polygons;
  }

  /**
   * Where the popup is attached: at the selected marker, or else at the shaded country of the
   * selected Hop, where the Viewer clicked it or, picked in the hop list, at the country's label.
   */
  private popupPoint(): { key: string; lat: number; lng: number } | null {
    const marker = this.markers().find((candidate) => candidate.selected);
    if (marker !== undefined) return { key: marker.id, lat: marker.lat, lng: marker.lng };
    const country = this.shaded().find(({ shade }) => shade.selected);
    if (country === undefined) return null;
    return { key: country.shade.id, ...(this.clickedAt.get(country.shade.id) ?? country.shape.labelPoint) };
  }

  /** Where a Hop is on the globe: its marker, or its shaded country. */
  private hopPoint(hopIndex: number): GeoPoint | null {
    const marker = this.markers().find((candidate) => candidate.hopIndex === hopIndex);
    if (marker !== undefined) return { lat: marker.lat, lng: marker.lng };
    const country = this.shaded().find(({ shade }) => shade.hops.some(({ index }) => index === hopIndex));
    if (country === undefined) return null;
    return this.clickedAt.get(country.shade.id) ?? country.shape.labelPoint;
  }

  /** Takes an element back out of globe.gl's hands, hidden, until it is needed again. */
  private park(element: HTMLElement): void {
    element.hidden = true;
    this.view().nativeElement.appendChild(element);
  }

  /** The element kept under `key`, made by `make` the first time, moved to `point`. */
  private place(key: string, point: { lat: number; lng: number }, make: () => HTMLElement): GlobeElement {
    let placed = this.placed.get(key);
    if (placed === undefined) {
      placed = { lat: point.lat, lng: point.lng, element: make() };
      this.placed.set(key, placed);
    }
    placed.lat = point.lat;
    placed.lng = point.lng;
    return placed;
  }

  /** An anchor at a point on the globe holding `content`, so it turns with the globe. */
  private anchor(key: string, point: { lat: number; lng: number }, content: HTMLElement): GlobeElement {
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
  private popupAnchor({ key, lat, lng }: { key: string; lat: number; lng: number }): GlobeElement {
    return this.anchor(`popup:${key}`, { lat, lng }, this.popup().nativeElement);
  }

  /** The anchor holding a country's list of Hops, where it was clicked. */
  private countryListAnchor({ id, lat, lng }: OpenCountry): GlobeElement {
    return this.anchor(`list:${id}`, { lat, lng }, this.countryList().nativeElement);
  }

  private gapLabel(gap: GlobeLabel): GlobeElement {
    const placed = this.place(`gap:${gap.id}`, gap, () => document.createElement('span'));
    const label = placed.element;
    label.className = 'globe-gap-label';
    label.classList.toggle('globe-gap-label--faint', gap.faint);
    label.textContent = gap.text;
    return placed;
  }

  private markerElement(marker: GlobeMarker): GlobeElement {
    this.markerById.set(marker.id, marker);
    const placed = this.place(`marker:${marker.id}`, marker, () => this.createMarker(marker.id));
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
