import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { PREFERS_REDUCED_MOTION } from '../core/reduced-motion';
import { edgeFades } from '../core/strip-scroll';
import { KEEPS_POPUP } from '../trace/selection';
import { DnsRecordsFigure } from './figures/dns-records-figure';
import { DelegationFigure } from './figures/delegation-figure';
import { NetworksFigure } from './figures/networks-figure';
import { RoundTripsFigure } from './figures/round-trips-figure';
import { UrlPartsFigure } from './figures/url-parts-figure';
import { WaterfallFigure } from './figures/waterfall-figure';
import type { LessonId } from './lesson';
import { type Lesson, type ReadyLesson, adjacentReadyLesson, whatFollows } from './walkthrough';

/**
 * The open Walkthrough (#59): the rail of Lessons, the current Lesson with who measured it, what
 * happened in this Trace and how it works, and Back and Next (Done on the last Lesson). All its text
 * comes from `walkthrough`; the page decides which Lesson is open.
 */
@Component({
  selector: 'app-walkthrough-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [UrlPartsFigure, DnsRecordsFigure, DelegationFigure, RoundTripsFigure, NetworksFigure, WaterfallFigure],
  // A Lesson opens its Hop's popup: a click here must not close it again.
  host: { [KEEPS_POPUP]: '', '(window:resize)': 'measureRail()' },
  template: `
    <section #panel class="walkthrough" aria-labelledby="walkthrough-heading">
      <div class="top">
        <h2 id="walkthrough-heading">Walkthrough</h2>
        <button type="button" class="close" aria-label="Close the Walkthrough" (click)="closed.emit()">Close</button>
      </div>
      <div class="rail-row">
        <span id="walkthrough-lessons" class="rail-title">Lessons</span>
        <nav aria-labelledby="walkthrough-lessons">
          <!-- #59: on a narrow screen the rail scrolls; its edges fade where more Lessons lie past them. -->
          <ol
            #rail
            class="rail"
            [class.fade-start]="railFades().start"
            [class.fade-end]="railFades().end"
            (scroll)="measureRail()"
          >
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
      </div>

      <div class="lesson">
        <h3 #heading tabindex="-1">{{ lesson().heading }}</h3>
        @if (lesson().byline; as byline) {
          <p class="byline">{{ byline }}</p>
        }
        <!-- Each Lesson's own figure comes first, then what happened in words. -->
        @let current = lesson();
        @switch (current.id) {
          @case ('url') {
            <app-url-parts-figure [parts]="current.parts" />
          }
          @case ('dns') {
            <app-dns-records-figure [records]="current.records" />
            @if (current.delegation; as delegation) {
              <app-delegation-figure [ladder]="delegation" />
            }
          }
          @case ('round-trips') {
            <app-round-trips-figure [lesson]="current" />
          }
          @case ('networks') {
            <app-networks-figure [networks]="current.networks" />
          }
          @case ('http') {
            @if (current.waterfall; as waterfall) {
              <app-waterfall-figure [waterfall]="waterfall" />
            }
          }
        }
        @for (paragraph of lesson().whatHappened; track $index) {
          <p>{{ paragraph }}</p>
        }
        <!-- #60, #72: the Hop's popup opened at its chip in the Hop strip, off the globe. -->
        @if (hopAtChip(); as hop) {
          <p class="hop-elsewhere">
            @if (globe()) {
              Hop {{ hop }} has no marker on the globe.
            }
            <button type="button" class="explain-link" (click)="showInStrip.emit(hop)">Show Hop {{ hop }} in the Hop strip</button>
          </p>
        }
        <details>
          <summary>How it works</summary>
          @for (paragraph of lesson().howItWorks; track $index) {
            <p>{{ paragraph }}</p>
          }
        </details>
      </div>

      <div class="moves">
        <button type="button" [disabled]="previous() === null" (click)="go(previous())">
          {{ previous() === null ? 'Back' : 'Back: ' + previous()?.title }}
        </button>
        @switch (following().to) {
          @case ('end') {
            <!-- #59: a failed Trace ends on what the Viewer can do next, not a dead end. -->
            @if (failed()) {
              <button type="button" class="primary" (click)="tryAnother.emit()">Try another URL</button>
            } @else {
              <button type="button" class="primary" (click)="closed.emit()">Done</button>
            }
          }
          @case ('waiting') {
            <button type="button" class="primary" disabled>Next</button>
          }
          @default {
            <button type="button" class="primary" (click)="go(next())">Next: {{ next()?.title }}</button>
          }
        }
      </div>
    </section>
  `,
  styles: `
    /* The Walkthrough tab is its frame (#69): no box of its own. */
    .walkthrough {
      margin-block: 1rem 0.5rem;
      scroll-margin-top: 1rem;
    }
    .top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
    }
    h2 {
      margin: 0;
    }
    .rail button {
      padding: 0.25rem 0.6rem;
    }
    /* Quiet: it leaves the Walkthrough, it is not the Lesson's action. */
    .close {
      padding: 0.25rem 0.5rem;
      border: 0;
      border-radius: 0.25rem;
      background: none;
      color: var(--muted);
      cursor: pointer;
    }
    .close:hover {
      background: var(--raised);
      color: var(--text);
    }
    .rail-row {
      display: flex;
      align-items: baseline;
      gap: 0.75rem;
      margin-top: 0.75rem;
      border-bottom: 1px solid var(--line);
    }
    .rail-title {
      flex: none;
      color: var(--muted);
      font-size: 0.9em;
    }
    /* Narrow: the rail needs the whole row. The title stays for assistive technology, which names the nav by it. */
    @media (max-width: 40rem) {
      .rail-title {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
    }
    nav {
      min-width: 0;
    }
    /* A row that scrolls sideways when the Lessons don't fit (US-46). */
    .rail {
      position: relative;
      display: flex;
      gap: 0.25rem;
      margin: 0;
      padding: 0 0 0.25rem;
      list-style: none;
      overflow-x: auto;
      scrollbar-width: thin;
    }
    .rail.fade-start {
      mask-image: linear-gradient(to right, transparent, #000 2rem);
    }
    .rail.fade-end {
      mask-image: linear-gradient(to left, transparent, #000 2rem);
    }
    .rail.fade-start.fade-end {
      mask-image: linear-gradient(to right, transparent, #000 2rem, #000 calc(100% - 2rem), transparent);
    }
    .rail button {
      border: 1px solid transparent;
      border-radius: 0.375rem;
      background: none;
      color: var(--text);
      white-space: nowrap;
      cursor: pointer;
    }
    .rail button:hover:not([aria-disabled]) {
      border-color: transparent;
      background: var(--raised);
    }
    /* The current Lesson is the selection: amber. */
    .rail button[aria-current] {
      border-color: color-mix(in srgb, var(--accent) 60%, transparent);
      background: color-mix(in srgb, var(--accent) 14%, transparent);
      color: var(--accent);
      font-weight: 600;
    }
    .rail .waiting {
      color: var(--faint);
      cursor: default;
    }
    .reason {
      font-size: 0.85em;
    }
    .lesson {
      max-width: 65ch;
    }
    /* The Lesson is what the Viewer reads: its heading leads the panel. */
    h3 {
      margin: 1.25rem 0 0.25rem;
      font-size: 1.375rem;
      line-height: 1.25;
      text-wrap: balance;
    }
    h3:focus {
      outline: none;
    }
    h3:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .byline {
      margin: 0 0 0.75rem;
      color: var(--muted);
      font-size: 0.9em;
    }
    details {
      margin-top: 1rem;
    }
    summary {
      cursor: pointer;
      font-weight: 600;
    }
    .moves {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      margin-top: 1.25rem;
    }
    .moves {
      flex-wrap: wrap;
    }
  `,
})
export class WalkthroughPanel {
  /** Every Lesson of the Walkthrough, in order: ready and waiting. */
  readonly lessons = input.required<readonly Lesson[]>();
  /** The open Lesson. */
  readonly lesson = input.required<ReadyLesson>();
  /** The Hop the Lesson opened, when its popup is at its chip in the Hop strip rather than on the globe; else `null`. */
  readonly hopAtChip = input<number | null>(null);
  /** Whether there is a globe, so the Lesson can say the Hop is not on it. */
  readonly globe = input(false);
  /** The Trace failed: the last Lesson leads back to the URL field instead of closing. */
  readonly failed = input(false);
  /**
   * Whether the heading takes the focus as the panel appears: yes when the Viewer asked for a Lesson,
   * no when they only came back to its tab, where the focus stays on the tab (#69).
   */
  readonly focusOnOpen = input(true);
  readonly lessonChange = output<LessonId>();
  readonly tryAnother = output();
  readonly showInStrip = output<number>();
  readonly closed = output();

  protected readonly previous = computed(() => adjacentReadyLesson(this.lessons(), this.lesson().id, -1));
  protected readonly following = computed(() => whatFollows(this.lessons(), this.lesson().id));
  protected readonly next = computed(() => {
    const following = this.following();
    return following.to === 'lesson' ? following.lesson : null;
  });
  /** Whether Lessons lie past the rail's start or end, out of view, so that edge fades. */
  protected readonly railFades = signal({ start: false, end: false });

  private readonly rail = viewChild.required<ElementRef<HTMLElement>>('rail');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  private readonly lessonId = computed(() => this.lesson().id);
  private readonly prefersReducedMotion = inject(PREFERS_REDUCED_MOTION);
  private opened = false;

  constructor() {
    // A new Lesson takes the focus to its heading (US-45); new numbers for the same one do not. A
    // heading out of view, as when "Explain the Path" opens the panel far above, first brings the
    // panel into view, so the Viewer sees where they are.
    afterRenderEffect(() => {
      this.lessonId();
      const appearing = !this.opened;
      this.opened = true;
      if (appearing && !untracked(this.focusOnOpen)) {
        this.centreCurrentLesson();
        return;
      }
      const heading = this.heading().nativeElement;
      const { top, bottom } = heading.getBoundingClientRect();
      if (top < 0 || bottom > window.innerHeight) {
        const behavior = this.prefersReducedMotion() ? 'auto' : 'smooth';
        this.panel().nativeElement.scrollIntoView({ block: 'start', behavior });
      }
      heading.focus({ preventScroll: true });
      this.centreCurrentLesson();
    });
  }

  /** Scrolls the rail sideways, never the page, so the current Lesson sits in its centre. */
  private centreCurrentLesson(): void {
    const rail = this.rail().nativeElement;
    const current = rail.querySelector<HTMLElement>('[aria-current]');
    if (current !== null && rail.scrollWidth > rail.clientWidth) {
      const left = current.offsetLeft - (rail.clientWidth - current.offsetWidth) / 2;
      rail.scrollTo({ left, behavior: this.prefersReducedMotion() ? 'auto' : 'smooth' });
    }
    this.measureRail();
  }

  protected measureRail(): void {
    this.railFades.set(edgeFades(this.rail().nativeElement));
  }

  protected go(lesson: ReadyLesson | null): void {
    if (lesson !== null) this.lessonChange.emit(lesson.id);
  }
}
