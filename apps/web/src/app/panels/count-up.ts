import { ChangeDetectionStrategy, Component, Injectable, ViewEncapsulation, computed, input } from '@angular/core';
import { NgxNumberTickerComponent } from '@omnedia/ngx-number-ticker';

/** How long a number counts up for (ms). The line turns back into plain text just before it ends. */
export const COUNT_UP_MS = 1200;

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
 * Remembers which values have counted up already (FR-47), so each counts once when it arrives and
 * never again: not when the Viewer comes back to its tab, which draws it anew.
 */
@Injectable({ providedIn: 'root' })
export class CountedOnce {
  private readonly counted = new WeakSet();

  /** Whether `value` is new here; from now on it isn't. */
  first(value: object): boolean {
    if (this.counted.has(value)) return false;
    this.counted.add(value);
    return true;
  }
}

/**
 * A line of measured text whose first number counts up (FR-47), with NGXUI's number ticker. The
 * counting is decoration, so assistive technology reads the measured line instead, from the start.
 * The page decides when it counts; otherwise, or with no number, the line is plain text.
 */
@Component({
  selector: 'app-count-up',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The ticker draws its number as a paragraph: inline here, inside the line.
  encapsulation: ViewEncapsulation.None,
  imports: [NgxNumberTickerComponent],
  template: `
    @if (counting() && parts(); as parts) {
      <span class="visually-hidden">{{ text() }}</span>
      <span aria-hidden="true"
        >{{ parts.before
        }}<om-number-ticker [countDuration]="COUNT_UP_MS" [transformFunction]="parts.format" [countTo]="parts.value" />{{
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
