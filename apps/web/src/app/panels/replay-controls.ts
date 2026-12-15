import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { REPLAY_SPEEDS, type ReplayClock, type ReplaySpeed } from '../globe/replay';

/**
 * The Replay's controls (FR-22): play or pause, restart, and the speed. It says what the animation
 * is: measured round-trip times replayed, never captured packets (principle 3). Native buttons and
 * radios, so every control works from the keyboard with a visible label.
 */
@Component({
  selector: 'app-replay-controls',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="replay" aria-labelledby="replay-heading">
      <h2 id="replay-heading">Replay</h2>
      <p class="hint">A replay of measured round-trip times, not live packets.</p>
      <div class="controls">
        <button type="button" (click)="togglePlaying.emit()">{{ clock().playing ? 'Pause' : 'Play' }}</button>
        <button type="button" (click)="restart.emit()">Restart</button>
        <fieldset role="radiogroup" aria-labelledby="replay-speed-legend">
          <legend id="replay-speed-legend">Speed</legend>
          @for (speed of SPEEDS; track speed) {
            <label>
              <input
                type="radio"
                name="replay-speed"
                [value]="speed"
                [checked]="speed === clock().speed"
                (change)="speedChange.emit(speed)"
              />
              {{ speed }}×
            </label>
          }
        </fieldset>
      </div>
    </section>
  `,
  styles: `
    .hint {
      color: #555;
      font-size: 0.9em;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
    }
    button {
      padding: 0.25rem 0.75rem;
    }
    fieldset {
      display: flex;
      gap: 0.75rem;
      align-items: center;
      margin: 0;
      border: 0;
      padding: 0;
    }
    legend {
      float: left;
      margin-right: 0.25rem;
      font-weight: 600;
    }
  `,
})
export class ReplayControls {
  readonly clock = input.required<ReplayClock>();
  readonly togglePlaying = output();
  readonly restart = output();
  readonly speedChange = output<ReplaySpeed>();

  protected readonly SPEEDS = REPLAY_SPEEDS;
}
