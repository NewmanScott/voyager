import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TraceSummary } from '@voyager/contracts';
import { hopCountText, totalRttText } from './route-text';

/** The Hop counts, whether the Destination answered, and the total RTT of a ready Trace (FR-10). */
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
      </ul>
    </section>
  `,
})
export class TraceSummaryPanel {
  readonly summary = input.required<TraceSummary>();

  protected readonly hopCounts = computed(() => hopCountText(this.summary()));

  protected readonly totalRtt = computed(() => totalRttText(this.summary()));
}
