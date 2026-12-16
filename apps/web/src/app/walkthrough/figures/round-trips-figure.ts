import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { type RoundTripsLesson, roundTripsView } from '../round-trips';

/** The Round trips Lesson's figure (#62): each sum, the shortest possible round trip and the measured one drawn to scale. */
@Component({
  selector: 'app-round-trips-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (sum of view().sums; track sum.hop) {
      <div class="sum" [class.impossible]="sum.impossible" role="group" [attr.aria-labelledby]="'sum-' + sum.hop">
        <p class="sum-title" [id]="'sum-' + sum.hop">{{ sum.title }}</p>
        <p class="distance"><strong>About {{ sum.distance }} km</strong> from the Origin</p>
        <div class="bar-row">
          <p><strong>At least {{ sum.minimumMs }} ms</strong> there and back at the speed of light in fibre</p>
          <span class="bar floor" aria-hidden="true" [style.inline-size.%]="sum.minimumShare"></span>
        </div>
        <div class="bar-row">
          <p>
            <strong>{{ sum.measuredMs }} ms</strong> measured by {{ view().measurer }}, at its fastest{{
              sum.impossible ? ': faster than light allows' : ''
            }}
          </p>
          <span class="bar measured" aria-hidden="true" [style.inline-size.%]="sum.measuredShare"></span>
        </div>
      </div>
    }
  `,
  styles: `
    .sum {
      display: grid;
      gap: 0.5rem;
      margin: 0 0 1rem;
      padding-block: 0.75rem;
      border-block: 1px solid var(--line);
      font-variant-numeric: tabular-nums;
    }
    .sum + .sum {
      margin-top: -1rem;
      border-top: 0;
    }
    p {
      margin: 0;
    }
    .sum-title {
      font-weight: 600;
    }
    .distance {
      color: var(--muted);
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
    /* Data colours, at least 3:1 against the panel: grey for the limit light sets, blue for the measurement, red for one that beats it. Amber stays for selection. */
    .floor {
      background: var(--faint);
    }
    .measured {
      background: var(--data);
    }
    .impossible .measured {
      background: var(--danger);
    }
  `,
})
export class RoundTripsFigure {
  readonly lesson = input.required<RoundTripsLesson>();

  protected readonly view = computed(() => roundTripsView(this.lesson()));
}
