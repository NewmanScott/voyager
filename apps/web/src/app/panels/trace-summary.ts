import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Destination, TraceSummary } from '@voyager/contracts';
import { destinationLocationText, destinationNetworkText, hopCountText, totalRttText } from './route-text';

/**
 * The Hop counts, whether the Destination answered, the total RTT, and the Destination's network
 * and approximate location, of a ready Trace (FR-10).
 */
@Component({
  selector: 'app-trace-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading">Summary</h2>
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
