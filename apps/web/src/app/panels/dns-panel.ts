import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { DnsRecord, DnsResult } from '@voyager/contracts';

/** Every resolved record with its TTL, labelled with who resolved it, the traced IP marked (FR-10). */
@Component({
  selector: 'app-dns-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="dns-heading">
      <div class="top">
        <h2 id="dns-heading">DNS</h2>
        <!-- #61: opens the DNS Lesson. -->
        @if (explainable()) {
          <button type="button" class="explain" (click)="explain.emit()">Explain DNS</button>
        }
      </div>
      <p class="resolver">Resolved by {{ dns().resolver }}</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Value</th>
            <th scope="col">TTL</th>
          </tr>
        </thead>
        <tbody>
          @for (record of dns().records; track $index) {
            <tr [class.traced]="isTraced(record)">
              <td>{{ record.type }}</td>
              <td>
                <code>{{ record.value }}</code>
                @if (isTraced(record)) {
                  <span class="badge">Traced</span>
                }
              </td>
              <td>{{ record.ttl === null ? '—' : record.ttl + ' s' }}</td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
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
    .traced {
      background: #eef6ff;
    }
    .badge {
      margin-left: 0.5rem;
      padding: 0 0.4rem;
      border-radius: 0.25rem;
      background: #1d4ed8;
      color: #fff;
      font-size: 0.8em;
    }
    .resolver {
      color: #555;
    }
  `,
})
export class DnsPanel {
  readonly dns = input.required<DnsResult>();
  /** The DNS Lesson is ready, so "Explain DNS" can open it (#61). */
  readonly explainable = input(false);
  readonly explain = output();

  /** Whether `record` is the A record picked as the Destination: the traced IP. */
  protected isTraced(record: DnsRecord): boolean {
    return record.type === 'A' && record.value === this.dns().destinationIp;
  }
}
