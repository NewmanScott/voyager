import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Hop } from '@voyager/contracts';
import { toHopRow } from './route-text';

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

  protected readonly rows = computed(() => this.hops().map(toHopRow));
}
