import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Hop } from '@voyager/contracts';

/** One row of the hop list, as text. */
interface HopRow {
  index: number;
  kind: Hop['kind'];
  address: string;
  hostname: string;
  rtt: string;
  loss: string;
}

const NONE = '—';

function ms(value: number): string {
  return `${value} ms`;
}

function percent(value: number | null): string {
  return value === null ? NONE : `${value} %`;
}

/** FR-12: an Internal Hop shows only its latency; a Silent Hop has no address and no RTT. */
function toRow(hop: Hop): HopRow {
  switch (hop.kind) {
    case 'responding':
      return {
        index: hop.index,
        kind: hop.kind,
        address: hop.ip,
        hostname: hop.hostname ?? NONE,
        rtt: ms(hop.rtt.avgMs),
        loss: percent(hop.lossPercent),
      };
    case 'silent':
      return { index: hop.index, kind: hop.kind, address: 'No response', hostname: NONE, rtt: NONE, loss: percent(hop.lossPercent) };
    case 'internal':
      return {
        index: hop.index,
        kind: hop.kind,
        address: 'Internal hop',
        hostname: NONE,
        rtt: hop.rtt === null ? NONE : ms(hop.rtt.avgMs),
        loss: NONE,
      };
  }
}

/** Every Hop of the Route in TTL order, filled in as each is discovered (FR-6, FR-11, FR-12). */
@Component({
  selector: 'app-hop-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="hops-heading">
      <h2 id="hops-heading">Hops</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Hop</th>
            <th scope="col">Address</th>
            <th scope="col">Hostname</th>
            <th scope="col">Average RTT</th>
            <th scope="col">Loss</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.index) {
            <tr [class]="row.kind">
              <td>{{ row.index }}</td>
              <td>
                @if (row.kind === 'responding') {
                  <code>{{ row.address }}</code>
                } @else {
                  {{ row.address }}
                }
              </td>
              <td>{{ row.hostname }}</td>
              <td>{{ row.rtt }}</td>
              <td>{{ row.loss }}</td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
  styles: `
    table {
      border-collapse: collapse;
      width: 100%;
    }
    th,
    td {
      text-align: left;
      padding: 0.25rem 0.5rem;
      border-bottom: 1px solid #ddd;
    }
    .silent,
    .internal {
      color: #555;
      font-style: italic;
    }
  `,
})
export class HopList {
  readonly hops = input.required<readonly Hop[]>();

  protected readonly rows = computed(() => this.hops().map(toRow));
}
