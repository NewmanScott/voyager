import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import type { CountryCode } from '@voyager/contracts';
import { HealthWarmup } from './core/health-warmup';
import { isPopupOnGlobe } from './globe/country-shading';
import { GlobeFallback } from './globe/globe-fallback';
import { type GlobeMarker, selectionOf, toGlobeRoute } from './globe/globe-route';
import { GlobeViewComponent, type HopFocus } from './globe/globe-view';
import { WEBGL_AVAILABLE } from './globe/webgl';
import { DnsPanel } from './panels/dns-panel';
import { FailureNotice } from './panels/failure-notice';
import { HopList } from './panels/hop-list';
import { HopPopup } from './panels/hop-popup';
import { HttpCheckPanel } from './panels/http-check-panel';
import { PhaseIndicator } from './panels/phase-indicator';
import { selectionDetails } from './panels/route-text';
import { TraceSummaryPanel } from './panels/trace-summary';
import type { FailureAction } from './trace/failure-messages';
import type { HopSelection } from './trace/selection';
import { TraceStore } from './trace/trace-store';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PhaseIndicator,
    DnsPanel,
    FailureNotice,
    TraceSummaryPanel,
    HttpCheckPanel,
    HopList,
    HopPopup,
    GlobeViewComponent,
    GlobeFallback,
  ],
})
export class App {
  private readonly warmup = inject(HealthWarmup);
  protected readonly trace = inject(TraceStore);

  /** Without WebGL the globe is replaced by a text route summary (FR-27). */
  protected readonly webGl = inject(WEBGL_AVAILABLE);
  /** The Hop the Viewer points at in the hop list or on the globe; each highlights it in the other (FR-14). */
  protected readonly highlightedHop = signal<HopSelection | null>(null);
  /** The Hop whose popup is open: only one at a time (FR-17). */
  protected readonly selectedHop = signal<HopSelection | null>(null);
  /** The IP being traced, once DNS has picked it. */
  protected readonly destinationIp = computed(() => this.trace.destination()?.ip ?? null);
  protected readonly globeRoute = computed(() =>
    toGlobeRoute({
      phase: this.trace.phase(),
      origin: this.trace.origin(),
      destinationIp: this.destinationIp(),
      hops: this.trace.hops(),
      highlightedHop: this.highlightedHop(),
      selectedHop: this.selectedHop(),
    }),
  );

  /** globe.gl could not be loaded, so, as without WebGL, every popup opens in the hop list (FR-27). */
  protected readonly globeFailed = signal(false);
  /** The countries the globe has a shape for, once it has loaded them (#45). */
  protected readonly countriesWithShapes = signal<ReadonlySet<CountryCode>>(new Set());
  /**
   * Whether the open popup sits on the globe (FR-17): at its marker, or at its country when it is
   * located only to a country the globe shades (#45). Any other Hop (Unplaced, Silent or Internal)
   * has its popup under its row in the hop list instead, as without WebGL (FR-27).
   */
  protected readonly popupOnGlobe = computed(
    () => this.webGl && !this.globeFailed() && isPopupOnGlobe(this.globeRoute(), this.countriesWithShapes()),
  );

  /** The camera turns to a Hop each time the Viewer opens its popup, even the one already open (FR-14). */
  protected readonly focusedHopId = signal<HopFocus | null>(null);

  /** The text of the open popup on the globe; `null` when none is open. */
  protected readonly popupDetails = computed(() =>
    selectionDetails(this.selectedHop(), {
      origin: this.trace.origin(),
      hops: this.trace.hops(),
      destinationIp: this.destinationIp(),
    }),
  );

  private readonly urlInput = viewChild.required<ElementRef<HTMLInputElement>>('urlInput');
  private readonly globe = viewChild(GlobeViewComponent);

  private readonly state = this.warmup.state;
  protected readonly version = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.version : null;
  });
  protected readonly ready = computed(() => this.version() !== null);

  constructor() {
    this.warmup.start();
  }

  /** Opens the popup of a Hop or the Origin, from the hop list or the globe, or closes it (`null`). */
  protected select(selection: HopSelection | null): void {
    this.selectedHop.set(selection);
    if (typeof selection === 'number') this.focusedHopId.set({ hopId: selection });
  }

  /**
   * A Hop picked in the hop list, far below the globe: when its popup opens on the globe, the globe
   * scrolls into view so the Viewer sees it, on every pick (FR-14, #43). A marker click never scrolls.
   */
  protected onListSelect(selection: HopSelection | null): void {
    this.select(selection);
    if (selection !== null && this.popupOnGlobe()) this.globe()?.reveal();
  }

  protected onMarkerClick(marker: GlobeMarker): void {
    this.select(selectionOf(marker));
  }

  protected onMarkerHover(marker: GlobeMarker | null): void {
    this.highlightedHop.set(marker === null ? null : selectionOf(marker));
  }

  protected onSubmit(event: Event, url: string): void {
    event.preventDefault();
    if (url.trim().length === 0) return;
    this.forgetHops();
    this.trace.submit(url.trim());
  }

  protected onFailureAction(action: FailureAction): void {
    if (action === 'retry') {
      this.forgetHops();
      this.trace.retry();
      return;
    }
    const input = this.urlInput().nativeElement;
    input.focus();
    input.select();
  }

  /** A new Trace has new Hops: a popup or highlight of the last one would name a Hop it doesn't have. */
  private forgetHops(): void {
    this.select(null);
    this.highlightedHop.set(null);
  }
}
