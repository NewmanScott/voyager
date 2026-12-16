import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { Waterfall } from '../http-lesson';

/** The HTTP Lesson's figure (#64): the HTTP Check's time to scale. The bar is for sight; the list under it says the same in words. */
@Component({
  selector: 'app-waterfall-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p id="waterfall-caption" class="caption">Where the {{ waterfall().totalMs }} ms went</p>
    <div class="waterfall" aria-hidden="true">
      <div class="bar">
        <div class="segments">
          @for (segment of waterfall().segments; track segment.label) {
            <span
              class="segment"
              [attr.data-segment]="$index"
              [style.left.%]="segment.start * 100"
              [style.width.%]="segment.width * 100"
            ></span>
          }
        </div>
        @if (waterfall().roundTrip; as roundTrip) {
          <span class="tick" [style.left.%]="roundTrip.at * 100"></span>
        }
      </div>
      <div class="axis">
        <span>0 ms</span>
        <span>{{ waterfall().totalMs }} ms</span>
      </div>
    </div>
    <ul class="times" aria-labelledby="waterfall-caption">
      @for (segment of waterfall().segments; track segment.label) {
        <li>
          <span class="swatch" [attr.data-segment]="$index"></span>
          <span class="name">{{ segment.label }}</span>&ngsp;
          <span class="ms">{{ segment.ms }} ms</span>
        </li>
      }
      @if (waterfall().roundTrip; as roundTrip) {
        <li>
          <span class="swatch tick-swatch"></span>
          <span class="name">Average round trip</span>&ngsp;
          <span class="ms">{{ roundTrip.ms }} ms</span>
        </li>
      }
    </ul>
  `,
  styles: `
    /*
     * Data, not selection: amber marks what is selected and focused, so the parts take one blue ramp,
     * light to dark as the request moves on. Each is at least 3:1 against the panel.
     */
    :host {
      --segment-0: #b5d3f5;
      --segment-1: #86b2e8;
      --segment-2: #5a90d6;
      --segment-3: #3d70b8;
      display: block;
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
      background: var(--raised);
    }
    .segment {
      position: absolute;
      inset-block: 0;
      /* A hairline between parts, so two neighbours of close colour stay apart. */
      box-shadow: inset -1px 0 0 var(--surface);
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
    /* The average round trip, measured from the start of the bar; it overhangs the bar, light edged in dark, so it reads over any part. */
    .tick {
      position: absolute;
      inset-block: -0.3125rem;
      width: 2px;
      margin-left: -1px;
      background: var(--text);
      box-shadow: 0 0 0 1px var(--bg);
    }
    .axis {
      display: flex;
      justify-content: space-between;
      margin-top: 0.25rem;
      color: var(--muted);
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
      background: var(--text);
    }
    .ms {
      justify-self: end;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class WaterfallFigure {
  readonly waterfall = input.required<Waterfall>();
}
