import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { HttpCheck } from '@voyager/contracts';
import { httpCheckText } from './http-check-text';

/** The HTTP Check from the Probe that measured the Route (FR-10). A redirect is text, never a link. */
@Component({
  selector: 'app-http-check-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="http-check-heading">
      <h2 id="http-check-heading">HTTP Check</h2>
      <p>{{ view().outcome }}</p>
      @if (view().redirect; as redirect) {
        <p>{{ redirect }}</p>
      }
      @if (view().timings.length > 0) {
        <dl>
          @for (timing of view().timings; track timing.label) {
            <dt>{{ timing.label }}</dt>
            <dd>{{ timing.value }}</dd>
          }
        </dl>
      }
    </section>
  `,
  styles: `
    dl {
      display: grid;
      grid-template-columns: max-content max-content;
      gap: 0.25rem 1rem;
    }
    dd {
      margin: 0;
    }
  `,
})
export class HttpCheckPanel {
  readonly check = input.required<HttpCheck>();

  protected readonly view = computed(() => httpCheckText(this.check()));
}
