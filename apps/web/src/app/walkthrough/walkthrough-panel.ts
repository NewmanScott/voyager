import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { PREFERS_REDUCED_MOTION } from '../globe/replay-player';
import { KEEPS_POPUP } from '../trace/selection';
import type { LessonId } from './lesson';
import { roundTripsView } from './round-trips';
import { type Lesson, type ReadyLesson, adjacentReadyLesson, whatFollows } from './walkthrough';

/**
 * The open Walkthrough (#59): the rail of Lessons, the current Lesson with who measured it, what
 * happened in this Trace and how it works, and Back and Next (Done on the last Lesson). All its text
 * comes from `walkthrough`; the page decides which Lesson is open.
 */
@Component({
  selector: 'app-walkthrough-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A Lesson opens its Hop's popup: a click here must not close it again.
  host: { [KEEPS_POPUP]: '' },
  template: `
    <section #panel class="walkthrough" aria-labelledby="walkthrough-heading">
      <div class="top">
        <h2 id="walkthrough-heading">Walkthrough</h2>
        <button type="button" class="close" aria-label="Close the Walkthrough" (click)="closed.emit()">Close</button>
      </div>
      <div class="rail-row">
        <span id="walkthrough-lessons" class="rail-title">Lessons</span>
        <nav aria-labelledby="walkthrough-lessons">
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
      </div>

      <div class="lesson">
        <h3 #heading tabindex="-1">{{ lesson().heading }}</h3>
        @if (lesson().measuredBy; as measuredBy) {
          <p class="measured-by">{{ measuredBy }}</p>
        }
        @if (urlParts(); as parts) {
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
        <!-- #61: the name, each alias in chain order, then every address, the Destination marked. -->
        @if (dnsRecords(); as records) {
          <ol class="dns-records" aria-label="DNS answer">
            @for (record of records; track $index) {
              <li [class.destination]="record.destination">
                <span class="record-type">{{ record.label }}</span>
                <span class="record-value">
                  <code>{{ record.value }}</code>
                  <span class="note">{{ record.note }}</span>
                </span>
              </li>
            }
          </ol>
        }
        <!-- #64: the HTTP Check's time to scale. The bar is for sight; the list under it says the same in words. -->
        @if (waterfall(); as waterfall) {
          <div class="waterfall-figure">
            <p id="waterfall-caption" class="caption">Where the {{ waterfall.totalMs }} ms went</p>
            <div class="waterfall" aria-hidden="true">
              <div class="bar">
                <div class="segments">
                  @for (segment of waterfall.segments; track segment.label) {
                    <span
                      class="segment"
                      [attr.data-segment]="$index"
                      [style.left.%]="segment.start * 100"
                      [style.width.%]="segment.width * 100"
                    ></span>
                  }
                </div>
                @if (waterfall.roundTrip; as roundTrip) {
                  <span class="tick" [style.left.%]="roundTrip.at * 100"></span>
                }
              </div>
              <div class="axis">
                <span>0 ms</span>
                <span>{{ waterfall.totalMs }} ms</span>
              </div>
            </div>
            <ul class="times" aria-labelledby="waterfall-caption">
              @for (segment of waterfall.segments; track segment.label) {
                <li>
                  <span class="swatch" [attr.data-segment]="$index"></span>
                  <span class="name">{{ segment.label }}</span>&ngsp;
                  <span class="ms">{{ segment.ms }} ms</span>
                </li>
              }
              @if (waterfall.roundTrip; as roundTrip) {
                <li>
                  <span class="swatch tick-swatch"></span>
                  <span class="name">One round trip</span>&ngsp;
                  <span class="ms">{{ roundTrip.ms }} ms</span>
                </li>
              }
            </ul>
          </div>
        }
        @for (paragraph of lesson().whatHappened; track $index) {
          <p>{{ paragraph }}</p>
        }
        <!-- #62: the sum laid out, the shortest possible round trip and the measured one drawn to scale. -->
        @if (roundTrips(); as roundTrips) {
          @for (sum of roundTrips.sums; track sum.hop) {
            <div class="sum" [class.impossible]="sum.impossible" role="group" [attr.aria-labelledby]="'sum-' + sum.hop">
              <p class="sum-title" [id]="'sum-' + sum.hop">{{ sum.title }}</p>
              <p class="distance"><strong>About {{ sum.distance }} km</strong> from the Origin</p>
              <div class="bar-row">
                <p><strong>At least {{ sum.minimumMs }} ms</strong> there and back at the speed of light in fibre</p>
                <span class="bar floor" aria-hidden="true" [style.inline-size.%]="sum.minimumShare"></span>
              </div>
              <div class="bar-row">
                <p>
                  <strong>{{ sum.measuredMs }} ms</strong> measured by {{ roundTrips.measurer }}, at its fastest{{
                    sum.impossible ? ': faster than light allows' : ''
                  }}
                </p>
                <span class="bar measured" aria-hidden="true" [style.inline-size.%]="sum.measuredShare"></span>
              </div>
            </div>
          }
        }
        @if (networks(); as networks) {
          <ol class="networks" aria-label="Networks on the Route">
            @for (network of networks; track network.hop) {
              <li>
                <!-- The space inside keeps "Hop 2" and the name apart when read aloud. -->
                <span class="network-hop">Hop {{ network.hop }} </span>
                <span>{{ network.name }}</span>
              </li>
            }
          </ol>
        }
        <!-- #60: the Hop's popup opened in the hop list, which a Lesson never scrolls to by itself. -->
        @if (hopInList(); as hop) {
          <p class="hop-elsewhere">
            @if (globe()) {
              Hop {{ hop }} has no marker on the globe.
            }
            <button type="button" class="link" (click)="showInHopList.emit(hop)">Show Hop {{ hop }} in the hop list</button>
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
            <button type="button" class="primary" (click)="closed.emit()">Done</button>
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
    .walkthrough {
      margin-block: 1rem;
      padding: 0.75rem 1rem 1rem;
      border: 1px solid #ddd;
      border-radius: 0.5rem;
      background: #fff;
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
      font-size: 1rem;
      font-weight: 600;
      color: #444;
    }
    button {
      padding: 0.25rem 0.75rem;
      font: inherit;
    }
    /* Quiet: it leaves the Walkthrough, it is not the Lesson's action. */
    .close {
      padding: 0.25rem 0.5rem;
      border: 0;
      border-radius: 0.25rem;
      background: none;
      color: #555;
      cursor: pointer;
    }
    .close:hover {
      background: #f3f3f3;
      color: #1a1a1a;
    }
    .rail-row {
      display: flex;
      align-items: baseline;
      gap: 0.75rem;
      margin-top: 0.75rem;
      border-bottom: 1px solid #ddd;
    }
    .rail-title {
      flex: none;
      color: #555;
      font-size: 0.9em;
    }
    nav {
      min-width: 0;
    }
    /* A row that scrolls sideways when the Lessons don't fit (US-46). */
    .rail {
      display: flex;
      gap: 0.25rem;
      margin: 0;
      padding: 0 0 0.25rem;
      list-style: none;
      overflow-x: auto;
    }
    .rail button {
      border: 1px solid transparent;
      border-radius: 0.375rem;
      background: none;
      color: #1a1a1a;
      white-space: nowrap;
      cursor: pointer;
    }
    .rail button:hover:not([aria-disabled]) {
      background: #f3f3f3;
    }
    .rail button[aria-current] {
      border-color: #e7c79a;
      background: #fff4e6;
      font-weight: 600;
    }
    .rail .waiting {
      color: #6b6b6b;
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
    /* Each network where the Route enters it, in Route order: the hand-offs read top to bottom. */
    .networks {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.375rem 0.75rem;
      margin: 0 0 0.75rem;
      padding: 0;
      list-style: none;
    }
    .networks li {
      display: contents;
    }
    .network-hop {
      color: #555;
      font-variant-numeric: tabular-nums;
    }
    .note {
      display: block;
      color: #555;
      font-size: 0.9em;
    }
    .dns-records {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.125rem 0.75rem;
      margin: 0 0 0.75rem;
      padding: 0;
      list-style: none;
    }
    .dns-records li {
      display: grid;
      grid-column: 1 / -1;
      grid-template-columns: subgrid;
      padding: 0.25rem 0.5rem;
      border: 1px solid transparent;
      border-radius: 0.375rem;
    }
    /* The A record that became the Destination: the same mark as the current Lesson on the rail. */
    .dns-records .destination {
      border-color: #e7c79a;
      background: #fff4e6;
    }
    .record-type {
      font-weight: 600;
    }
    .record-value {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .link {
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 0.15em;
      cursor: pointer;
    }
    /* #62: the sum, its two round trips drawn to one scale. */
    .sum {
      display: grid;
      gap: 0.5rem;
      margin: 1.25rem 0 0;
      padding-top: 0.75rem;
      border-top: 1px solid #e5e5e5;
      font-variant-numeric: tabular-nums;
    }
    .sum p {
      margin: 0;
    }
    .sum-title {
      font-weight: 600;
    }
    .distance {
      color: #444;
    }
    .bar-row {
      display: grid;
      gap: 0.25rem;
    }
    .bar {
      display: block;
      min-inline-size: 2px;
      block-size: 0.5rem;
      border-radius: 0.25rem;
    }
    .floor {
      background: #9a9384;
    }
    .measured {
      background: #ca8a04;
    }
    .impossible .measured {
      background: #b42318;
    }
    /* The waterfall (#64): one warm ramp, light to dark, as the request moves on through its parts. */
    .waterfall-figure {
      --segment-0: #f1c983;
      --segment-1: #e8a94b;
      --segment-2: #c27a17;
      --segment-3: #7c4a0b;
      margin: 0 0 1rem;
    }
    .caption {
      margin: 0 0 0.375rem;
      font-weight: 600;
    }
    .bar {
      position: relative;
      height: 1.75rem;
    }
    /* Clipped to the bar's rounded ends; the tick, outside it, overhangs. */
    .segments {
      position: absolute;
      inset: 0;
      overflow: hidden;
      border-radius: 0.25rem;
      background: #f3f3f3;
    }
    .segment {
      position: absolute;
      inset-block: 0;
      /* A hairline between parts, so two neighbours of close colour stay apart. */
      box-shadow: inset -1px 0 0 #fff;
    }
    [data-segment='0'] {
      background: var(--segment-0);
    }
    [data-segment='1'] {
      background: var(--segment-1);
    }
    [data-segment='2'] {
      background: var(--segment-2);
    }
    [data-segment='3'] {
      background: var(--segment-3);
    }
    /* One round trip, measured from the start of the bar; it overhangs the bar so it reads over any part. */
    .tick {
      position: absolute;
      inset-block: -0.3125rem;
      width: 2px;
      margin-left: -1px;
      background: #1a1a1a;
    }
    .axis {
      display: flex;
      justify-content: space-between;
      margin-top: 0.25rem;
      color: #555;
      font-size: 0.8em;
      font-variant-numeric: tabular-nums;
    }
    .times {
      display: grid;
      grid-template-columns: max-content max-content max-content;
      gap: 0.25rem 0.625rem;
      align-items: center;
      margin: 0.5rem 0 0;
      padding: 0;
      list-style: none;
    }
    .times li {
      display: contents;
    }
    .swatch {
      width: 0.75rem;
      height: 0.75rem;
      border-radius: 0.125rem;
    }
    .tick-swatch {
      justify-self: center;
      width: 2px;
      height: 1rem;
      border-radius: 0;
      background: #1a1a1a;
    }
    .ms {
      justify-self: end;
      font-variant-numeric: tabular-nums;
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
    .moves .primary:not(:disabled) {
      font-weight: 600;
    }
  `,
})
export class WalkthroughPanel {
  /** Every Lesson of the Walkthrough, in order: ready and waiting. */
  readonly lessons = input.required<readonly Lesson[]>();
  /** The open Lesson. */
  readonly lesson = input.required<ReadyLesson>();
  /** The Hop the Lesson opened, when its popup is in the hop list rather than on the globe; else `null`. */
  readonly hopInList = input<number | null>(null);
  /** Whether there is a globe, so the Lesson can say the Hop is not on it. */
  readonly globe = input(false);
  readonly lessonChange = output<LessonId>();
  readonly showInHopList = output<number>();
  readonly closed = output();

  protected readonly previous = computed(() => adjacentReadyLesson(this.lessons(), this.lesson().id, -1));
  protected readonly following = computed(() => whatFollows(this.lessons(), this.lesson().id));
  protected readonly next = computed(() => {
    const following = this.following();
    return following.to === 'lesson' ? following.lesson : null;
  });
  protected readonly roundTrips = computed(() => {
    const lesson = this.lesson();
    return lesson.id === 'round-trips' ? roundTripsView(lesson) : null;
  });

  protected readonly waterfall = computed(() => {
    const lesson = this.lesson();
    return lesson.id === 'http' ? lesson.waterfall : null;
  });
  protected readonly urlParts = computed(() => {
    const lesson = this.lesson();
    return lesson.id === 'url' ? lesson.parts : null;
  });
  protected readonly networks = computed(() => {
    const lesson = this.lesson();
    return lesson.id === 'networks' ? lesson.networks : null;
  });

  protected readonly dnsRecords = computed(() => {
    const lesson = this.lesson();
    return lesson.id === 'dns' ? lesson.records : null;
  });

  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  private readonly lessonId = computed(() => this.lesson().id);
  private readonly prefersReducedMotion = inject(PREFERS_REDUCED_MOTION);

  constructor() {
    // A new Lesson takes the focus to its heading (US-45); new numbers for the same one do not. A
    // heading out of view, as when "Explain the Path" opens the panel far above, first brings the
    // panel into view, so the Viewer sees where they are.
    afterRenderEffect(() => {
      this.lessonId();
      const heading = this.heading().nativeElement;
      const { top, bottom } = heading.getBoundingClientRect();
      if (top < 0 || bottom > window.innerHeight) {
        const behavior = this.prefersReducedMotion() ? 'auto' : 'smooth';
        this.panel().nativeElement.scrollIntoView({ block: 'start', behavior });
      }
      heading.focus({ preventScroll: true });
    });
  }

  protected go(lesson: ReadyLesson | null): void {
    if (lesson !== null) this.lessonChange.emit(lesson.id);
  }
}
