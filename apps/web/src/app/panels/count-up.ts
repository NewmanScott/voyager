import { ChangeDetectionStrategy, Component, DestroyRef, Directive, Injectable, type Signal, ViewEncapsulation, computed, inject, input, signal } from '@angular/core';
import { PREFERS_REDUCED_MOTION } from '../core/reduced-motion';
import { NgxNumberTickerComponent } from '@omnedia/ngx-number-ticker';

/** How long a number counts up for (ms). */
export const COUNT_UP_MS = 1200;
/** The line turns back into plain text this long before the ticker lands, so it settles on the measured value itself. */
const SETTLE_EARLY_MS = 100;
const NOT_COUNTING: Signal<boolean> = signal(false).asReadonly();

/** The parts of a line around its first number, which is the one that counts up. */
export interface CountUpParts {
  before: string;
  value: number;
  /** Digits after the point, so every step reads like the measured value ("3.0 ms", then "3.6 ms"). */
  decimals: number;
  after: string;
}

/** Splits `text` at its first number; `null` when it has none. */
export function countUpParts(text: string): CountUpParts | null {
  const match = /\d+(?:\.(\d+))?/.exec(text);
  if (match === null) return null;
  return {
    before: text.slice(0, match.index),
    value: Number(match[0]),
    decimals: match[1]?.length ?? 0,
    after: text.slice(match.index + match[0].length),
  };
}

/**
 * Remembers which values have counted up already (FR-45), so each counts once when it arrives and
 * never again: not when the Viewer comes back to its tab, which draws it anew.
 */
@Injectable({ providedIn: 'root' })
export class CountedOnce {
  private readonly counted = new WeakSet();
  private readonly reducedMotion = inject(PREFERS_REDUCED_MOTION);

  /**
   * Whether the lines of `value` count up now: for one count-up the first time it is shown, never
   * again, and never when the Viewer prefers reduced motion.
   */
  counting(value: object): Signal<boolean> {
    if (this.reducedMotion() || this.counted.has(value)) return NOT_COUNTING;
    this.counted.add(value);
    const counting = signal(true);
    setTimeout(() => {
      counting.set(false);
    }, COUNT_UP_MS - SETTLE_EARLY_MS);
    return counting.asReadonly();
  }
}

/**
 * Stops the number ticker it sits on when the ticker is removed. The ticker has no teardown of its
 * own: removed mid-count (the line settling, or the Viewer leaving the tab), it would go on asking
 * for animation frames until it landed, and FR-45 asks that it cost nothing once it stops. It keeps
 * its pending frame in a private field, so this reads that field; the count-up tests fail if a new
 * version of the ticker moves it.
 */
@Directive({ selector: 'om-number-ticker[appStopsWhenRemoved]' })
export class StopsWhenRemoved {
  private readonly ticker = inject(NgxNumberTickerComponent) as unknown as { frameId?: number };

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.ticker.frameId !== undefined) cancelAnimationFrame(this.ticker.frameId);
    });
  }
}

/**
 * A line of measured text whose first number counts up (FR-45), with NGXUI's number ticker. The
 * counting is decoration, so assistive technology reads the measured line instead, from the start.
 * The page decides when it counts; otherwise, or with no number, the line is plain text.
 */
@Component({
  selector: 'app-count-up',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The ticker draws its number as a paragraph: inline here, inside the line.
  encapsulation: ViewEncapsulation.None,
  imports: [NgxNumberTickerComponent, StopsWhenRemoved],
  template: `
    @if (counting() && parts(); as parts) {
      <span class="visually-hidden">{{ text() }}</span>
      <span aria-hidden="true"
        >{{ parts.before
        }}<om-number-ticker appStopsWhenRemoved [countDuration]="COUNT_UP_MS" [transformFunction]="parts.format" [countTo]="parts.value" />{{
          parts.after
        }}</span
      >
    } @else {
      {{ text() }}
    }
  `,
  styles: `
    app-count-up .om-number-ticker {
      display: inline;
      margin: 0;
    }
  `,
})
export class CountUp {
  readonly text = input.required<string>();
  readonly counting = input(false);

  protected readonly COUNT_UP_MS = COUNT_UP_MS;
  protected readonly parts = computed(() => {
    const parts = countUpParts(this.text());
    if (parts === null) return null;
    const { decimals } = parts;
    return { ...parts, format: (value: number) => value.toFixed(decimals) };
  });
}
