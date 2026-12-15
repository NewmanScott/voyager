import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { routeOutline, type GlobeRoute } from './globe-route';

/**
 * Takes the globe's place in a browser without WebGL (FR-27): the Route as text, from the Origin
 * through the Placed Hops to the Destination, in the globe's place on the stage. The Hops tab still
 * shows every Hop.
 */
@Component({
  selector: 'app-globe-fallback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="route-outline-heading">
      <h2 id="route-outline-heading">Route</h2>
      <p class="hint">The 3D globe needs WebGL, which this browser doesn't offer. Here is the Route as text.</p>
      @if (items().length > 0) {
        <ol>
          @for (item of items(); track $index) {
            <li>{{ item }}</li>
          }
        </ol>
      } @else {
        <p>No location to show yet.</p>
      }
    </section>
  `,
  styles: `
    section {
      max-width: 40rem;
    }
    h2 {
      margin-top: 0;
    }
    .hint {
      color: var(--muted);
    }
    ol {
      padding-inline-start: 1.25rem;
      line-height: 1.7;
    }
  `,
})
export class GlobeFallback {
  readonly route = input.required<GlobeRoute>();

  protected readonly items = computed(() => routeOutline(this.route()));
}
