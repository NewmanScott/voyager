import { ChangeDetectionStrategy, Component, type OnInit, type Signal, computed, inject, input, output, signal } from '@angular/core';
import type { Destination, TraceSummary } from '@voyager/contracts';
import { CountUp, CountedOnce } from './count-up';
import { destinationLocationText, destinationNetworkText, hopCountText, totalRttText } from './route-text';

/**
 * The Hop counts, whether the Destination answered, the total RTT, and the Destination's network
 * and approximate location, of a ready Trace (FR-10). As it arrives, the Hop total and the total RTT
 * count up once (FR-45), unless the Viewer prefers reduced motion.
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

  private readonly countedOnce = inject(CountedOnce);
  /** The numbers are counting up: only while this summary first shows (FR-45). */
  protected counting: Signal<boolean> = signal(false);

  ngOnInit(): void {
    this.counting = this.countedOnce.counting(this.summary());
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
