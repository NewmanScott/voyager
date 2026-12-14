import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { HealthWarmup } from './core/health-warmup';
import { GlobeFallback } from './globe/globe-fallback';
import { type GlobeMarker, toGlobeRoute } from './globe/globe-route';
import { GlobeViewComponent } from './globe/globe-view';
import { WEBGL_AVAILABLE } from './globe/webgl';
import { DnsPanel } from './panels/dns-panel';
import { FailureNotice } from './panels/failure-notice';
import { HopList } from './panels/hop-list';
import { HopPopup } from './panels/hop-popup';
import { HttpCheckPanel } from './panels/http-check-panel';
import { PhaseIndicator } from './panels/phase-indicator';
import { hopDetails, originDetails } from './panels/route-text';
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
  protected readonly globeRoute = computed(() =>
    toGlobeRoute({
      phase: this.trace.phase(),
      origin: this.trace.origin(),
      destinationIp: this.trace.destination()?.ip ?? null,
      hops: this.trace.hops(),
      highlightedHop: this.highlightedHop(),
      selectedHop: this.selectedHop(),
    }),
  );

  /** The camera turns to the Hop whose popup is open (FR-14). */
  protected readonly focusedHopId = computed(() => {
    const selected = this.selectedHop();
    return typeof selected === 'number' ? selected : null;
  });

  /** The text of the open popup on the globe; `null` when none is open. */
  protected readonly popupDetails = computed(() => {
    const selected = this.selectedHop();
    if (selected === 'origin') {
      const origin = this.trace.origin();
      return origin === null ? null : originDetails(origin);
    }
    const hop = this.trace.hops().find((candidate) => candidate.index === selected);
    return hop === undefined ? null : hopDetails(hop, this.trace.destination()?.ip ?? null);
  });

  private readonly urlInput = viewChild.required<ElementRef<HTMLInputElement>>('urlInput');

  private readonly state = this.warmup.state;
  protected readonly version = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.version : null;
  });
  protected readonly ready = computed(() => this.version() !== null);

  constructor() {
    this.warmup.start();
  }

  protected onMarkerClick(marker: GlobeMarker): void {
    this.selectedHop.set(marker.hopIndex ?? 'origin');
  }

  protected onMarkerHover(marker: GlobeMarker | null): void {
    this.highlightedHop.set(marker === null ? null : (marker.hopIndex ?? 'origin'));
  }

  protected onSubmit(event: Event, url: string): void {
    event.preventDefault();
    if (url.trim().length === 0) return;
    this.trace.submit(url.trim());
  }

  protected onFailureAction(action: FailureAction): void {
    if (action === 'retry') {
      this.trace.retry();
      return;
    }
    const input = this.urlInput().nativeElement;
    input.focus();
    input.select();
  }
}
