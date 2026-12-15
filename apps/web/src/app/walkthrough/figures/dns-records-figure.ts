import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { DnsRow } from '../dns-lesson';

/** The DNS Lesson's figure (#61): the name, each alias in chain order, then every address, the Destination marked. */
@Component({
  selector: 'app-dns-records-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol aria-label="DNS answer">
      @for (record of records(); track $index) {
        <li [class.destination]="record.destination">
          <span class="record-type">{{ record.label }}</span>
          <span class="record-value">
            <code>{{ record.value }}</code>
            @if (record.destination) {
              <span class="destination-badge">Destination</span>
            }
            <span class="note">{{ record.note }}</span>
          </span>
        </li>
      }
    </ol>
  `,
  styles: `
    ol {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.125rem 0.75rem;
      margin: 0 0 0.75rem;
      padding: 0;
      list-style: none;
    }
    li {
      display: grid;
      grid-column: 1 / -1;
      grid-template-columns: subgrid;
      padding: 0.25rem 0.5rem;
      border: 1px solid transparent;
      border-radius: 0.375rem;
    }
    /* The A record that became the Destination: the DNS panel's tint and badge, not the selection amber. */
    .destination {
      background: color-mix(in srgb, var(--data) 12%, transparent);
    }
    .record-type {
      font-weight: 600;
    }
    .record-value {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .note {
      display: block;
      color: var(--muted);
      font-size: 0.9em;
    }
  `,
})
export class DnsRecordsFigure {
  readonly records = input.required<readonly DnsRow[]>();
}
