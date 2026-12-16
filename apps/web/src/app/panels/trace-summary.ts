import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import type { Destination, TraceSummary } from '@voyager/contracts';
import { PREFERS_REDUCED_MOTION } from '../globe/replay-player';
import { COUNT_UP_MS, CountUp, CountedOnce } from './count-up';
import { destinationLocationText, destinationNetworkText, hopCountText, totalRttText } from './route-text';

/**
 * The Hop counts, whether the Destination answered, the total RTT, and the Destination's network
 * and approximate location, of a ready Trace (FR-10). As it arrives, the Hop total and the total RTT
 * count up once (FR-47), unless the Viewer prefers reduced motion.
 */
@Component({
  selector: 'app-trace-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CountUp],
  template: `
    <section aria-labelledby="summary-heading">
      <div class="panel-top">
        <h2 id="summary-heading">Summary</h2>
        <!-- #59: opens the Path Lesson, which opens the Destination Hop's popup: KEEPS_POPUP, so this click does not close it. -->
        @if (explainable()) {
          <button type="button" class="explain-link" data-keeps-popup (click)="explain.emit()">Explain the Path</button>
        }
      </div>
      <ul>
        <li><app-count-up [text]="hopCounts()" [counting]="counting()" /></li>
        <li>{{ summary().destinationReached ? 'Destination reached' : 'Destination not reached' }}</li>
        @if (totalRtt(); as totalRtt) {
          <li><app-count-up [text]="totalRtt" [counting]="counting()" /></li>
        }
        @if (destinationNetwork(); as destinationNetwork) {
          <li>{{ destinationNetwork }}</li>
        }
        @if (destinationLocation(); as destinationLocation) {
          <li>{{ destinationLocation }}</li>
        }
      </ul>
    </section>
  `,
})
export class TraceSummaryPanel implements OnInit {
  readonly summary = input.required<TraceSummary>();
  /** The enriched Destination; `null` when the Trace has none. */
  readonly destination = input<Destination | null>(null);
  /** The Path Lesson is ready, so "Explain the Path" can open it (#59). */
  readonly explainable = input(false);
  readonly explain = output();

  private readonly reducedMotion = inject(PREFERS_REDUCED_MOTION);
  private readonly countedOnce = inject(CountedOnce);
  private readonly destroyRef = inject(DestroyRef);
  /** The numbers are counting up: only while this summary first shows (FR-47). */
  protected readonly counting = signal(false);

  ngOnInit(): void {
    if (this.reducedMotion() || !this.countedOnce.first(this.summary())) return;
    this.counting.set(true);
    // Back to plain text just before the ticker lands, so the line settles on the measured value itself.
    const settle = setTimeout(() => {
      this.counting.set(false);
    }, COUNT_UP_MS - 100);
    this.destroyRef.onDestroy(() => {
      clearTimeout(settle);
    });
  }

  protected readonly hopCounts = computed(() => hopCountText(this.summary()));

  protected readonly totalRtt = computed(() => totalRttText(this.summary()));

  protected readonly destinationNetwork = computed(() => {
    const destination = this.destination();
    return destination === null ? null : destinationNetworkText(destination);
  });

  protected readonly destinationLocation = computed(() => {
    const destination = this.destination();
    return destination === null ? null : destinationLocationText(destination);
  });
}
