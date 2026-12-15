import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  input,
  output,
  viewChild,
} from '@angular/core';
import { KEEPS_POPUP } from '../trace/selection';
import { type Lesson, type LessonId, type ReadyLesson, nextReadyLesson } from './walkthrough';

/**
 * The open Walkthrough (#59): the rail of Lessons, the current Lesson with who measured it, what
 * happened in this Trace and how it works, and Back and Next. All its text comes from `walkthrough`;
 * the page decides which Lesson is open.
 */
@Component({
  selector: 'app-walkthrough-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A Lesson opens its Hop's popup: a click here must not close it again.
  host: { [KEEPS_POPUP]: '' },
  template: `
    <section class="walkthrough" aria-labelledby="walkthrough-heading">
      <div class="top">
        <h2 id="walkthrough-heading">Walkthrough</h2>
        <button type="button" class="close" aria-label="Close the Walkthrough" (click)="closed.emit()">Close</button>
      </div>
      <nav aria-label="Lessons">
        <ol class="rail">
          @for (item of lessons(); track item.id) {
            <li>
              @if (item.status === 'ready') {
                <button
                  type="button"
                  [attr.aria-current]="item.id === lesson().id ? 'step' : null"
                  (click)="lessonChange.emit(item.id)"
                >
                  {{ item.title }}
                </button>
              } @else {
                <button type="button" class="waiting" aria-disabled="true">
                  {{ item.title }} <span class="reason">{{ item.reason }}</span>
                </button>
              }
            </li>
          }
        </ol>
      </nav>

      <div class="lesson">
        <h3 #heading tabindex="-1">{{ lesson().heading }}</h3>
        @if (lesson().measuredBy; as measuredBy) {
          <p class="measured-by">{{ measuredBy }}</p>
        }
        @if (lesson().urlParts; as parts) {
          <dl class="url-parts">
            @for (part of parts; track part.label) {
              <div>
                <dt>{{ part.label }}</dt>
                <dd>
                  <code>{{ part.value }}</code>
                  <span class="note">{{ part.note }}</span>
                </dd>
              </div>
            }
          </dl>
        }
        @for (paragraph of lesson().whatHappened; track $index) {
          <p>{{ paragraph }}</p>
        }
        <details>
          <summary>How it works</summary>
          @for (paragraph of lesson().howItWorks; track $index) {
            <p>{{ paragraph }}</p>
          }
        </details>
      </div>

      <div class="steps">
        <button type="button" [disabled]="previous() === null" (click)="go(previous())">
          {{ previous() === null ? 'Back' : 'Back: ' + previous()?.title }}
        </button>
        <button type="button" [disabled]="next() === null" (click)="go(next())">
          {{ next() === null ? 'Next' : 'Next: ' + next()?.title }}
        </button>
      </div>
    </section>
  `,
  styles: `
    .walkthrough {
      margin-block: 1rem;
      padding: 0.75rem 1rem 1rem;
      border: 1px solid #ddd;
      border-radius: 0.5rem;
      background: #fff;
    }
    .top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
    }
    h2 {
      margin: 0;
      font-size: 1.1rem;
    }
    button {
      padding: 0.25rem 0.75rem;
      font: inherit;
    }
    /* A row that scrolls sideways when the Lessons don't fit (US-46). */
    .rail {
      display: flex;
      gap: 0.25rem;
      margin: 0.75rem 0 0;
      padding: 0 0 0.25rem;
      list-style: none;
      overflow-x: auto;
      border-bottom: 1px solid #ddd;
    }
    .rail button {
      border: 1px solid transparent;
      border-radius: 0.375rem 0.375rem 0 0;
      background: none;
      color: #1a1a1a;
      white-space: nowrap;
      cursor: pointer;
    }
    .rail button:hover:not([aria-disabled]) {
      background: #f3f3f3;
    }
    .rail button[aria-current] {
      border-color: #ddd;
      border-bottom-color: #fff;
      background: #fff4e6;
      font-weight: 600;
    }
    .rail .waiting {
      color: #6b6b6b;
      cursor: default;
    }
    .reason {
      font-size: 0.8em;
      font-style: italic;
    }
    .lesson {
      max-width: 65ch;
    }
    h3 {
      margin: 1rem 0 0.25rem;
      font-size: 1.05rem;
    }
    h3:focus {
      outline: none;
    }
    h3:focus-visible {
      outline: 2px solid #ca8a04;
      outline-offset: 2px;
    }
    .measured-by {
      margin: 0 0 0.75rem;
      color: #555;
      font-size: 0.9em;
    }
    .url-parts {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.375rem 0.75rem;
      margin: 0 0 0.75rem;
    }
    .url-parts div {
      display: contents;
    }
    .url-parts dt {
      font-weight: 600;
    }
    .url-parts dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .note {
      display: block;
      color: #555;
      font-size: 0.9em;
    }
    details {
      margin-top: 0.75rem;
    }
    summary {
      cursor: pointer;
      font-weight: 600;
    }
    .steps {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      margin-top: 1rem;
    }
  `,
})
export class WalkthroughPanel {
  /** Every Lesson of the Walkthrough, in order: ready and waiting. */
  readonly lessons = input.required<readonly Lesson[]>();
  /** The open Lesson. */
  readonly lesson = input.required<ReadyLesson>();
  readonly lessonChange = output<LessonId>();
  readonly closed = output();

  protected readonly previous = computed(() => nextReadyLesson(this.lessons(), this.lesson().id, -1));
  protected readonly next = computed(() => nextReadyLesson(this.lessons(), this.lesson().id, 1));

  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  private readonly lessonId = computed(() => this.lesson().id);

  constructor() {
    // A new Lesson takes the focus to its heading (US-45); new numbers for the same one do not.
    afterRenderEffect(() => {
      this.lessonId();
      this.heading().nativeElement.focus();
    });
  }

  protected go(lesson: ReadyLesson | null): void {
    if (lesson !== null) this.lessonChange.emit(lesson.id);
  }
}
