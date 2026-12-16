import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  type Signal,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { CountryCode } from '@voyager/contracts';
import { HealthWarmup } from './core/health-warmup';
import { isPopupOnGlobe } from './globe/country-shading';
import { GlobeFallback } from './globe/globe-fallback';
import { type GlobeMarker, selectionOf, toGlobeRoute } from './globe/globe-route';
import { GlobeViewComponent, type HopFocus } from './globe/globe-view';
import { replayCurrentHop, replayPacket, replaySegments } from './globe/replay';
import { ReplayPlayer } from './globe/replay-player';
import { SpaceBackdrop } from './globe/space-backdrop';
import { WEBGL_AVAILABLE } from './globe/webgl';
import { AboutDialog } from './panels/about-dialog';
import { DnsPanel } from './panels/dns-panel';
import { FailureNotice } from './panels/failure-notice';
import { HopList } from './panels/hop-list';
import { HopPopup } from './panels/hop-popup';
import { HopStrip } from './panels/hop-strip';
import { HttpCheckPanel } from './panels/http-check-panel';
import { PhaseIndicator } from './panels/phase-indicator';
import { ReplayControls } from './panels/replay-controls';
import { selectionDetails } from './panels/route-text';
import { SheetHandle } from './panels/sheet-handle';
import { TraceSummaryPanel } from './panels/trace-summary';
import { ViewerLocationControl } from './panels/viewer-location-control';
import { type ViewerTab, ViewerTabs, viewerTabId } from './panels/viewer-tabs';
import type { FailureAction } from './trace/failure-messages';
import type { HopSelection } from './trace/selection';
import { TraceStore } from './trace/trace-store';
import { viewerLocationView } from './viewer/viewer-location';
import { ViewerLocationService } from './viewer/viewer-location-service';
import type { LessonId } from './walkthrough/lesson';
import { firstReadyLesson, lessonHop, readyLesson, walkthrough } from './walkthrough/walkthrough';
import { WalkthroughPanel } from './walkthrough/walkthrough-panel';
import { hopExplanations } from './walkthrough/hop-explanations';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AboutDialog,
    PhaseIndicator,
    DnsPanel,
    FailureNotice,
    TraceSummaryPanel,
    HttpCheckPanel,
    HopList,
    HopPopup,
    HopStrip,
    GlobeViewComponent,
    GlobeFallback,
    ReplayControls,
    ViewerLocationControl,
    WalkthroughPanel,
    ViewerTabs,
    SheetHandle,
    SpaceBackdrop,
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

  /** globe.gl could not be loaded, so, as without WebGL, every popup opens at its chip (FR-27, #72). */
  protected readonly globeFailed = signal(false);
  /** There is a globe: WebGL is available and globe.gl loaded (FR-27). */
  protected readonly globeWorking = computed(() => this.webGl && !this.globeFailed());
  /** The countries the globe has a shape for, once it has loaded them (#45). */
  protected readonly countriesWithShapes = signal<ReadonlySet<CountryCode>>(new Set());
  /**
   * Whether the open popup sits on the globe (FR-17): at its marker, or at its country when it is
   * located only to a country the globe shades (#45). Any other Hop (Unplaced, Silent or Internal)
   * has its popup at its chip in the Hop strip instead, as without WebGL (FR-27, #72).
   */
  protected readonly popupOnGlobe = computed(
    () => this.globeWorking() && isPopupOnGlobe(this.globeRoute(), this.countriesWithShapes()),
  );

  protected readonly replay = inject(ReplayPlayer);
  /** The Replay's segments: the drawn arcs, in Route order (FR-19). */
  private readonly replaySegments = computed(() => replaySegments(this.globeRoute(), this.trace.hops()));
  /**
   * There is a Replay once the Trace is `ready`, on a globe with at least one arc. Without one (no
   * WebGL, or globe.gl failed to load) there is nothing to animate, so its controls are hidden (FR-27).
   */
  protected readonly replayable = computed(
    () => this.globeWorking() && this.trace.phase() === 'ready' && this.replaySegments().length > 0,
  );
  /** Where the globe draws the packet; `null` with no Replay. Only the globe reads it, so a frame changes nothing else (#68). */
  protected readonly packet = computed(() => {
    const clock = this.replay.clock();
    return clock === null || !this.replayable() ? null : replayPacket(this.replaySegments(), clock.elapsedMs);
  });
  /** The Hop the packet is at, which the Hop strip marks in step with the globe (#71); `null` with no Replay. */
  protected readonly replayHop = computed(() => {
    const clock = this.replay.clock();
    return clock === null || !this.replayable() ? null : replayCurrentHop(this.replaySegments(), clock.elapsedMs);
  });

  protected readonly viewerLocation = inject(ViewerLocationService);
  /** The Viewer Location's marker and text: apart from the Route, so no arc and no Replay reach it (FR-15). */
  protected readonly viewerLocationView = computed(() => viewerLocationView(this.viewerLocation.state()));

  /** The camera turns to a Hop each time the Viewer opens its popup, even the one already open (FR-14). */
  protected readonly focusedHopId = signal<HopFocus | null>(null);

  /** The text of the open popup, on the globe or at its chip; `null` when none is open. */
  protected readonly popupDetails = computed(() =>
    selectionDetails(this.selectedHop(), {
      origin: this.trace.origin(),
      hops: this.trace.hops(),
      destinationIp: this.destinationIp(),
    }),
  );

  /** The Lessons of this Trace's Walkthrough, filled in as the Trace runs (#59). */
  protected readonly lessons = computed(() =>
    walkthrough({
      phase: this.trace.phase(),
      target: this.trace.target(),
      dns: this.trace.dns(),
      destination: this.trace.destination(),
      origin: this.trace.origin(),
      hops: this.trace.hops(),
      summary: this.trace.summary(),
      httpCheck: this.trace.httpCheck(),
      warnings: this.trace.warnings(),
      failure: this.trace.failure()?.code ?? null,
      anycast: this.trace.enrichedDestination()?.anycast ?? false,
    }),
  );
  /** The entry point shows once a Lesson is ready; it never opens the Walkthrough by itself. */
  protected readonly walkthroughReady = computed(() => firstReadyLesson(this.lessons()) !== null);
  /** Which Lesson the Viewer has open, or none. */
  private readonly openLessonId = signal<LessonId | null>(null);
  protected readonly openLesson = computed(() => {
    const id = this.openLessonId();
    return id === null ? null : readyLesson(this.lessons(), id);
  });
  /** The hop rows with an "Explain" link: Silent and Internal Hops, and where the ASN changes (#63). */
  protected readonly hopExplanations = computed(() => hopExplanations(this.lessons(), this.trace.hops()));
  /** The panel's open tab (#69): page state, not a route. A new Trace opens the Trace tab. */
  protected readonly tab = signal<ViewerTab>('trace');
  protected readonly tabId = computed(() => viewerTabId(this.tab()));
  /**
   * The Viewer asked for a Lesson (the entry button, an "Explain" link), so its heading takes the
   * focus as the Walkthrough tab opens; coming back to the tab leaves the focus on the tab (#69).
   */
  protected readonly lessonAsked = signal(false);
  /**
   * On a narrow screen the panel is a bottom sheet (#73, FR-28): collapsed, it shows the header, the
   * URL form and the phase indicator; expanded, the tabs too. A wide screen shows everything either way.
   */
  protected readonly sheetExpanded = signal(false);
  private readonly tabpanel = viewChild.required<ElementRef<HTMLElement>>('tabpanel');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly panelDetails = viewChild.required<ElementRef<HTMLElement>>('panelDetails');
  private readonly sheetHandle: Signal<ElementRef<HTMLElement>> = viewChild.required(SheetHandle, { read: ElementRef });
  /** The ready Lessons, so a panel's "Explain" link shows only when its Lesson can open (#60, #61, #64). */
  protected readonly readyLessons = computed(
    () => new Set(this.lessons().flatMap((lesson) => (lesson.status === 'ready' ? [lesson.id] : []))),
  );
  /**
   * The open Lesson's Hop when its popup is at its chip in the Hop strip rather than on the globe: the
   * Lesson then offers to take the Viewer there (#60, #72).
   */
  protected readonly lessonHopAtChip = computed(() => {
    const hop = this.openLesson() === null ? null : this.lessonOpenedHop();
    return hop !== null && this.selectedHop() === hop && !this.popupOnGlobe() ? hop : null;
  });
  /** The Hop the open Lesson opened: its focus Hop, or the row whose "Explain" link opened it. */
  private readonly lessonOpenedHop = signal<number | null>(null);
  private readonly walkthroughEntry = viewChild<ElementRef<HTMLButtonElement>>('walkthroughEntry');
  private readonly hopStrip = viewChild(HopStrip);
  private readonly injector = inject(Injector);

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
    // A Replay starts when the Trace is ready, and a new Trace stops it (FR-19).
    effect(() => {
      const replayable = this.replayable();
      untracked(() => {
        if (replayable) this.replay.start();
        else this.replay.stop();
      });
    });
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

  /**
   * Opens the Walkthrough at a Lesson: the first ready one by default. A Lesson about a Hop opens that
   * Hop's popup the way a click on it would, on the globe or at its chip (#59, #72): its own focus Hop,
   * or `atHop`, the row whose "Explain" link opened it. The Replay is left as it is.
   */
  protected openWalkthrough(id: LessonId | null = null, atHop: number | null = null): void {
    const lesson = id === null ? firstReadyLesson(this.lessons()) : readyLesson(this.lessons(), id);
    if (lesson === null) return;
    this.lessonAsked.set(true);
    // On a narrow screen the Lesson asked for is in the sheet's expanded part (#73).
    this.sheetExpanded.set(true);
    this.showTab('walkthrough');
    this.openLessonId.set(lesson.id);
    const hop = atHop ?? lessonHop(lesson);
    this.lessonOpenedHop.set(hop);
    if (hop === null) return;
    this.select(hop);
  }

  /**
   * The Lesson's "Show Hop N in the Hop strip" (#72): selects the Hop, opening its popup at its chip
   * again if the Viewer closed it, and gives its chip the focus. The open tab stays as it is.
   */
  protected showInStrip(hop: number): void {
    this.select(hop);
    afterNextRender(() => this.hopStrip()?.focusChip(hop), { injector: this.injector });
  }

  /** A tab the Viewer picked: a Walkthrough already open there keeps the focus off its heading (#69). */
  protected onTabChange(tab: ViewerTab): void {
    this.lessonAsked.set(false);
    this.showTab(tab);
  }

  /** Opens `tab`, from the top: what was scrolled to in the last tab means nothing in this one. */
  private showTab(tab: ViewerTab): void {
    if (tab === this.tab()) return;
    this.tab.set(tab);
    this.tabpanel().nativeElement.scrollTop = 0;
    // An expanded bottom sheet scrolls as a whole (#73): scrolled past the tabs, it goes back to them,
    // just under its handle. The docked panel never scrolls as a whole, so this leaves it alone.
    const pastTabs =
      this.sheetHandle().nativeElement.getBoundingClientRect().bottom -
      this.panelDetails().nativeElement.getBoundingClientRect().top;
    if (pastTabs > 0) this.panel().nativeElement.scrollTop -= pastTabs;
  }

  /** Closes the Walkthrough; its entry point, back in its place, takes the focus. */
  protected closeWalkthrough(): void {
    this.openLessonId.set(null);
    afterNextRender(() => this.walkthroughEntry()?.nativeElement.focus(), { injector: this.injector });
  }

  /**
   * A new Trace has new Hops: a popup or highlight of the last one would name a Hop it doesn't have,
   * and the Walkthrough of the last one would mix two Traces.
   */
  private forgetHops(): void {
    this.select(null);
    this.highlightedHop.set(null);
    this.openLessonId.set(null);
    this.showTab('trace');
  }
}
