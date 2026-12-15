import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { HttpCheck } from '@voyager/contracts';
import { httpCheckText } from './http-check-text';

/** The HTTP Check from the Probe that measured the Route (FR-10). A redirect is text, never a link. */
@Component({
  selector: 'app-http-check-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="http-check-heading">
      <div class="top">
        <h2 id="http-check-heading">HTTP Check</h2>
        <!-- #64: opens the HTTP Lesson of the Walkthrough. -->
        @if (explainable()) {
          <button type="button" class="explain" (click)="explain.emit()">Explain the HTTP Check</button>
        }
      </div>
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
  /** The HTTP Lesson is ready, so "Explain the HTTP Check" can open it (#64). */
  readonly explainable = input(false);
  readonly explain = output();

  protected readonly view = computed(() => httpCheckText(this.check()));
}
