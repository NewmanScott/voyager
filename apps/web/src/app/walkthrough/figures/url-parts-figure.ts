import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { UrlPart } from '../walkthrough';

/** The URL Lesson's figure (#60): the Target's URL, part by part, each with what it is for. */
@Component({
  selector: 'app-url-parts-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl>
      @for (part of parts(); track part.label) {
        <div>
          <dt>{{ part.label }}</dt>
          <dd>
            <code>{{ part.value }}</code>
            <span class="note">{{ part.note }}</span>
          </dd>
        </div>
      }
    </dl>
  `,
  styles: `
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.375rem 0.75rem;
      margin: 0 0 0.75rem;
    }
    div {
      display: contents;
    }
    dt {
      font-weight: 600;
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .note {
      display: block;
      color: var(--muted);
      font-size: 0.9em;
    }
  `,
})
export class UrlPartsFigure {
  readonly parts = input.required<readonly UrlPart[]>();
}
