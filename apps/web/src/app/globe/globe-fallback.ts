import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { routeOutline, type GlobeRoute } from './globe-route';

/**
 * Takes the globe's place in a browser without WebGL (FR-27): the Route as text, from the Origin
 * through the Placed Hops to the Destination, in the globe's place on the stage. The Hops tab still
 * shows every Hop. The Placed name servers of the Delegation Path follow in a list of their own,
 * as the globe draws them apart from the Route (#94).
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
    @if (route().nameServers.length > 0) {
      <section aria-labelledby="name-servers-heading">
        <h3 id="name-servers-heading">Name servers</h3>
        <p class="hint">Placed servers that answered the DNS lookup. The packet never passes them.</p>
        <ul>
          @for (server of route().nameServers; track server.id) {
            <li>{{ server.label }}</li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    section {
      max-width: 40rem;
    }
    h2 {
      margin-top: 0;
    }
    h3 {
      margin-bottom: 0;
    }
    .hint {
      color: var(--muted);
    }
    ol,
    ul {
      padding-inline-start: 1.25rem;
      line-height: 1.7;
    }
  `,
})
export class GlobeFallback {
  readonly route = input.required<GlobeRoute>();

  protected readonly items = computed(() => routeOutline(this.route()));
}
