import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { DelegationLadder } from '../dns-lesson';

/** The DNS Lesson's Delegation Path (#92): each name server the Probe asked, top down, with its time; the last one gave the Answer. */
@Component({
  selector: 'app-delegation-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure>
      <ol aria-label="Delegation Path">
        @for (reply of ladder().replies; track $index) {
          <li>
            <span class="zone">{{ reply.zone }}</span>
            <span class="server">
              <code>{{ reply.server }}</code>
              <span class="time">{{ reply.time }}</span>
              <span class="note">{{ reply.note }}</span>
            </span>
          </li>
        }
      </ol>
      <figcaption>{{ ladder().measuredBy }}</figcaption>
    </figure>
  `,
  styles: `
    figure {
      margin: 0 0 0.75rem;
    }
    ol {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.125rem 0.75rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: grid;
      grid-column: 1 / -1;
      grid-template-columns: subgrid;
      padding: 0.25rem 0.5rem;
    }
    .zone {
      font-weight: 600;
    }
    .server {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .time {
      margin-left: 0.5rem;
      color: var(--data);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .note,
    figcaption {
      display: block;
      color: var(--muted);
      font-size: 0.9em;
    }
    figcaption {
      padding: 0 0.5rem;
    }
  `,
})
export class DelegationFigure {
  readonly ladder = input.required<DelegationLadder>();
}
