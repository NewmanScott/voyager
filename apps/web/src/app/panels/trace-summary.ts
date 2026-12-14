import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TraceSummary } from '@voyager/contracts';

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

  protected readonly hopCounts = computed(() => {
    const { total, responding, silent, internal } = this.summary().hopCount;
    return `${total} ${total === 1 ? 'Hop' : 'Hops'}: ${responding} responding, ${silent} silent, ${internal} internal`;
  });

  /** "to destination" only when the Destination answered: otherwise it's the RTT at the last Responding Hop. */
  protected readonly totalRtt = computed(() => {
    const { totalRttMs, destinationReached } = this.summary();
    if (totalRttMs === null) return null;
    return destinationReached
      ? `Total RTT to destination: ${totalRttMs} ms`
      : `Total RTT at the last responding Hop: ${totalRttMs} ms`;
  });
}
