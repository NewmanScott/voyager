import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { RouteNetwork } from '../route-shape';

/** The Networks Lesson's figure (#63): each network where the Route enters it, in Route order. */
@Component({
  selector: 'app-networks-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol aria-label="Networks on the Route">
      @for (network of networks(); track network.hop) {
        <li>
          <!-- The space inside keeps "Hop 2" and the name apart when read aloud. -->
          <span class="network-hop">Hop {{ network.hop }} </span>
          <span>{{ network.name }}</span>
        </li>
      }
    </ol>
  `,
  styles: `
    /* The hand-offs read top to bottom. */
    ol {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.375rem 0.75rem;
      margin: 0 0 0.75rem;
      padding: 0;
      list-style: none;
    }
    li {
      display: contents;
    }
    .network-hop {
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class NetworksFigure {
  readonly networks = input.required<readonly RouteNetwork[]>();
}
