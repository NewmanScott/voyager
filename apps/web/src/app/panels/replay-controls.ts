import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { REPLAY_SPEEDS, type ReplayClock, type ReplaySpeed } from '../globe/replay';

/**
 * The Replay's controls (FR-22), at the Hop strip's left end (FR-46): play or pause, restart, and
 * the speed. It says what the animation is: measured round-trip times replayed, never captured
 * packets (principle 3). Native buttons and radios, so every control works from the keyboard with a
 * visible label.
 */
@Component({
  selector: 'app-replay-controls',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="replay" aria-labelledby="replay-heading">
      <!-- The hint says what the controls play; the heading names the region for assistive technology. -->
      <h2 id="replay-heading" class="visually-hidden">Replay</h2>
      <div class="controls">
        <button type="button" class="play" aria-describedby="replay-hint" (click)="togglePlaying.emit()">{{ clock().playing ? 'Pause' : 'Play' }}</button>
        <button type="button" class="restart" (click)="restart.emit()">Restart</button>
        <fieldset role="radiogroup" aria-labelledby="replay-speed-legend">
          <legend id="replay-speed-legend">Speed</legend>
          <span class="speeds">
            @for (speed of SPEEDS; track speed) {
              <label>
                <input
                  type="radio"
                  name="replay-speed"
                  [value]="speed"
                  [checked]="speed === clock().speed"
                  (change)="speedChange.emit(speed)"
                />{{ speed }}×
              </label>
            }
          </span>
        </fieldset>
      </div>
      <p id="replay-hint" class="hint">A replay of measured round-trip times, not live packets.</p>
    </section>
  `,
  styles: `
    /* FR-46: compact, at the Hop strip's left end: one row of controls over the hint. */
    .replay {
      display: grid;
      gap: 0.3125rem;
      font-size: 0.75rem;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.375rem;
      align-items: center;
    }
    button {
      min-height: 1.75rem;
      padding: 0.125rem 0.625rem;
    }
    /* Wide enough for "Pause" or "Play", so the row never shifts as it toggles. */
    .play {
      min-width: 3.75rem;
    }
    fieldset {
      display: flex;
      gap: 0.375rem;
      align-items: center;
      margin: 0 0 0 0.25rem;
      border: 0;
      padding: 0;
    }
    legend {
      float: left;
      color: var(--muted);
    }
    /* The speeds as one segmented control: native radios, so the arrow keys move between them. */
    .speeds {
      display: inline-flex;
      border: 1px solid var(--line);
      border-radius: 0.375rem;
      overflow: hidden;
    }
    label {
      position: relative;
      display: inline-flex;
      align-items: center;
      min-height: 1.75rem;
      padding: 0 0.4375rem;
      color: var(--muted);
      cursor: pointer;
    }
    label + label {
      border-left: 1px solid var(--line);
    }
    label:hover {
      color: var(--text);
    }
    input {
      position: absolute;
      inset: 0;
      margin: 0;
      opacity: 0;
      appearance: none;
      cursor: pointer;
    }
    label:has(input:checked) {
      background: var(--raised);
      color: var(--text);
      font-weight: 600;
    }
    label:has(input:focus-visible) {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
    .hint {
      margin: 0;
      color: var(--faint);
      font-size: 0.6875rem;
    }
    /*
     * #73: on a narrow screen, where the strip sits above the bottom sheet, only play/pause shows. The
     * hint still describes it for assistive technology; About & privacy says the same for everyone.
     */
    @media (max-width: 47.5rem) {
      .restart,
      fieldset {
        display: none;
      }
      .hint {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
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
