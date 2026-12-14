import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  InjectionToken,
  ViewEncapsulation,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { GlobeInstance } from 'globe.gl';
import { z } from 'zod';
import { KEEPS_POPUP } from '../trace/selection';
import type { GlobeArc, GlobeLabel, GlobeMarker } from './globe-route';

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
}

/** The self-hosted Natural Earth 110m land (public domain; see public/geo/README.md). */
const LAND_URL = 'geo/ne_110m_land.geojson';

const LandFile = z.object({ features: z.array(z.looseObject({ type: z.literal('Feature') })) });

/**
 * Loads globe.gl (and three.js with it) with a dynamic `import()`, so it sits in its own chunk
 * outside the initial bundle, alongside the land polygons.
 */
async function loadGlobeLibrary(): Promise<GlobeLibrary> {
  const [library, response] = await Promise.all([import('globe.gl'), fetch(LAND_URL)]);
  if (!response.ok) throw new Error(`The land file answered ${response.status}`);
  const land = LandFile.parse(await response.json());
  return { Globe: library.default, land: land.features };
}

/** How the wrapper gets globe.gl. Tests provide a fake, as globe.gl needs WebGL. */
export const GLOBE_LIBRARY = new InjectionToken<() => Promise<GlobeLibrary>>('GLOBE_LIBRARY', {
  providedIn: 'root',
  factory: () => loadGlobeLibrary,
});

/**
 * One HTML element on the globe: a marker, the "N hops not shown" label of a dashed arc, or the
 * popup at the selected marker.
 */
type GlobeElement = { marker: GlobeMarker } | { gap: GlobeLabel } | { popupAt: GlobeMarker };

/** globe.gl hands each accessor back one of the objects it was given, typed only as `object`. */
const ofArc =
  <T>(read: (arc: GlobeArc) => T) =>
  (arc: object): T =>
    read(arc as GlobeArc);
const ofElement =
  <T>(read: (element: GlobeElement) => T) =>
  (element: object): T =>
    read(element as GlobeElement);
const pointOf = (element: GlobeElement): GlobeMarker | GlobeLabel =>
  'gap' in element ? element.gap : 'popupAt' in element ? element.popupAt : element.marker;

const ZOOM_STEP = 0.7;
const MIN_ALTITUDE = 0.3;
const MAX_ALTITUDE = 5;
const CAMERA_MS = 600;
const ARC_RGB = '255, 170, 80';
const ARC_COLOUR = `rgba(${ARC_RGB}, 0.9)`;
const FAINT_ARC_COLOUR = `rgba(${ARC_RGB}, 0.35)`;
/** The space around the globe. The stylesheet reads it as `--globe-background`. */
const BACKGROUND_COLOUR = '#0b1020';

/**
 * The globe (FR-15, FR-16, FR-18): a thin adapter over globe.gl (ADR-0001). It draws the markers and
 * arcs it is given and reports clicks and hovers; the mapping from the Trace is done in
 * `toGlobeRoute`. The popup it is given as content is attached to the selected marker, so it turns
 * with the globe (FR-17). With no marker selected it is hidden: a Hop with no marker has its popup in
 * the hop list, never at a guessed place on the globe.
 */
@Component({
  selector: 'app-globe-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The markers are created for globe.gl outside the template, so their styles can't be scoped.
  encapsulation: ViewEncapsulation.None,
  host: { '[style.--globe-background]': 'BACKGROUND_COLOUR' },
  template: `
    <div #view class="globe-view">
      <div #canvas class="globe-canvas"></div>
      <div #popup class="globe-popup" hidden><ng-content /></div>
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
  /** The Hop the camera points at: each new request turns it there, even to the same Hop. */
  readonly focusedHopId = input<HopFocus | null>(null);
  readonly markerClick = output<GlobeMarker>();
  readonly markerHover = output<GlobeMarker | null>();

  protected readonly ZOOM_STEP = ZOOM_STEP;
  protected readonly BACKGROUND_COLOUR = BACKGROUND_COLOUR;
  protected readonly loadFailed = signal(false);
  private readonly globe = signal<GlobeInstance | null>(null);
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');
  private readonly view = viewChild.required<ElementRef<HTMLElement>>('view');
  private readonly popup = viewChild.required<ElementRef<HTMLElement>>('popup');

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
        },
      );
    });

    effect(() => {
      const globe = this.globe();
      if (globe === null) return;
      const selected = this.markers().find((marker) => marker.selected);
      const elements: GlobeElement[] = [
        ...this.markers().map((marker) => ({ marker })),
        ...this.labels().map((gap) => ({ gap })),
        ...(selected === undefined ? [] : [{ popupAt: selected }]),
      ];
      if (selected === undefined) this.parkPopup();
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
      const focused = untracked(this.markers).find((marker) => marker.hopIndex !== null && marker.hopIndex === hopId);
      if (globe === null || focused === undefined) return;
      globe.pointOfView({ lat: focused.lat, lng: focused.lng }, CAMERA_MS);
    });
  }

  /** Multiplies the camera altitude by `factor`: below 1 zooms in (FR-16). */
  protected zoom(factor: number): void {
    const globe = this.globe();
    if (globe === null) return;
    const altitude = Math.min(Math.max(globe.pointOfView().altitude * factor, MIN_ALTITUDE), MAX_ALTITUDE);
    globe.pointOfView({ altitude }, CAMERA_MS / 2);
  }

  private create({ Globe, land }: GlobeLibrary, element: HTMLElement): GlobeInstance {
    return new Globe(element)
      .width(element.clientWidth)
      .height(element.clientHeight)
      .backgroundColor(BACKGROUND_COLOUR)
      .polygonsData(land)
      .polygonCapColor(() => '#24483f')
      .polygonSideColor(() => 'rgba(0, 0, 0, 0)')
      .polygonStrokeColor(() => '#4f7d70')
      .polygonAltitude(0.004)
      .htmlLat(ofElement((element) => pointOf(element).lat))
      .htmlLng(ofElement((element) => pointOf(element).lng))
      .htmlElement(ofElement((element) => this.element(element)))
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

  /** Takes the popup back out of globe.gl's hands, hidden, until a marker is selected again. */
  private parkPopup(): void {
    const popup = this.popup().nativeElement;
    popup.hidden = true;
    this.view().nativeElement.appendChild(popup);
  }

  /** The HTML element globe.gl places for a marker, a gap label or the popup. */
  private element(globeElement: GlobeElement): HTMLElement {
    if ('popupAt' in globeElement) {
      // A fresh anchor each time: globe.gl drops the old one, and the popup moves with it.
      const anchor = document.createElement('div');
      anchor.className = 'globe-popup-anchor';
      const popup = this.popup().nativeElement;
      popup.hidden = false;
      anchor.appendChild(popup);
      return anchor;
    }
    if ('gap' in globeElement) {
      const { gap } = globeElement;
      const label = document.createElement('span');
      label.className = 'globe-gap-label';
      if (gap.faint) label.classList.add('globe-gap-label--faint');
      label.textContent = gap.text;
      return label;
    }
    const { marker } = globeElement;
    const element = document.createElement('button');
    element.type = 'button';
    // The hop list is the keyboard path (#24), so the markers stay out of the tab order.
    element.tabIndex = -1;
    element.className = `globe-marker globe-marker--${marker.kind}`;
    if (marker.faint) element.classList.add('globe-marker--faint');
    if (marker.highlighted) element.classList.add('globe-marker--highlighted');
    // A click on a marker picks its Hop, which switches the popup rather than closing it.
    element.setAttribute(KEEPS_POPUP, '');
    element.style.setProperty('--marker-colour', marker.colour);
    element.setAttribute('aria-label', marker.label);
    element.title = marker.label;
    element.addEventListener('click', () => {
      this.markerClick.emit(marker);
    });
    element.addEventListener('mouseenter', () => {
      this.markerHover.emit(marker);
    });
    element.addEventListener('mouseleave', () => {
      this.markerHover.emit(null);
    });
    return element;
  }
}
