import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Destination, TraceSummary } from '@voyager/contracts';
import { destinationLocationText, destinationNetworkText, hopCountText, totalRttText } from './route-text';

/**
 * The Hop counts, whether the Destination answered, the total RTT, and the Destination's network
 * and approximate location, of a ready Trace (FR-10).
 */
@Component({
  selector: 'app-trace-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .top {
      display: flex;
      align-items: baseline;
      gap: 0.75rem;
    }
    .explain {
      padding: 0;
      border: 0;
      background: none;
      font: inherit;
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 0.15em;
      cursor: pointer;
    }
  `,
  template: `
    <section aria-labelledby="summary-heading">
      <div class="top">
        <h2 id="summary-heading">Summary</h2>
        <!-- #59: opens the Path Lesson, which opens the Destination Hop's popup: KEEPS_POPUP, so this click does not close it. -->
        @if (explainable()) {
          <button type="button" class="explain" aria-label="Explain the Path" data-keeps-popup (click)="explain.emit()">
            Explain
          </button>
        }
      </div>
      <ul>
        <li>{{ hopCounts() }}</li>
        <li>{{ summary().destinationReached ? 'Destination reached' : 'Destination not reached' }}</li>
        @if (totalRtt(); as totalRtt) {
          <li>{{ totalRtt }}</li>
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
export class TraceSummaryPanel {
  readonly summary = input.required<TraceSummary>();
  /** The enriched Destination; `null` when the Trace has none. */
  readonly destination = input<Destination | null>(null);
  /** The Path Lesson is ready, so "Explain" can open it (#59). */
  readonly explainable = input(false);
  readonly explain = output();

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
