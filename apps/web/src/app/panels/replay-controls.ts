import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { REPLAY_SPEEDS, type ReplaySpeed } from '../globe/replay';

/**
 * The Replay's controls (FR-22), at the Hop strip's left end (FR-44): play or pause, restart, and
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
        <!-- #76: drawn, not written, so the controls leave the strip's band to its chips. Named for assistive technology. -->
        <button type="button" class="play icon" [attr.aria-label]="playing() ? 'Pause' : 'Play'" aria-describedby="replay-hint" (click)="togglePlaying.emit()">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            @if (playing()) {
              <rect x="3.5" y="3" width="3" height="10" rx="0.75" />
              <rect x="9.5" y="3" width="3" height="10" rx="0.75" />
            } @else {
              <path d="M5 3.25v9.5a.5.5 0 0 0 .76.43l7.6-4.75a.5.5 0 0 0 0-.86L5.76 2.82A.5.5 0 0 0 5 3.25z" />
            }
          </svg>
        </button>
        <button type="button" class="restart icon" aria-label="Restart" (click)="restart.emit()">
          <svg viewBox="0 0 16 16" aria-hidden="true" class="stroke">
            <path d="M3.5 8a4.5 4.5 0 1 0 1.32-3.18" />
            <path d="M4.5 2v3h3" />
          </svg>
        </button>
        <fieldset role="radiogroup" aria-labelledby="replay-speed-legend">
          <legend id="replay-speed-legend" class="visually-hidden">Speed</legend>
          <span class="speeds">
            @for (option of SPEEDS; track option) {
              <label>
                <input
                  type="radio"
                  name="replay-speed"
                  [value]="option"
                  [checked]="option === speed()"
                  (change)="speedChange.emit(option)"
                />{{ option }}×
              </label>
            }
          </span>
        </fieldset>
      </div>
      <p id="replay-hint" class="hint">A replay of measured round-trip times, not live packets.</p>
    </section>
  `,
  styles: `
    /*
     * FR-44: compact, at the Hop strip's left end: one row of controls over the hint, which wraps to
     * the row's width rather than widening the controls' end of the band (#76).
     */
    .replay {
      display: grid;
      grid-template-columns: min-content;
      gap: 0.3125rem;
      font-size: 0.75rem;
    }
    .controls {
      width: max-content;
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
    /* Square, drawn controls: the same size playing or paused, so the row never shifts as it toggles. */
    .icon {
      display: inline-grid;
      place-items: center;
      width: 1.75rem;
      padding: 0;
    }
    svg {
      width: 0.875rem;
      height: 0.875rem;
      fill: currentColor;
    }
    svg.stroke {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.6;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    fieldset {
      display: flex;
      gap: 0.375rem;
      align-items: center;
      margin: 0 0 0 0.125rem;
      border: 0;
      padding: 0;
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
  readonly playing = input.required<boolean>();
  readonly speed = input.required<ReplaySpeed>();
  readonly togglePlaying = output();
  readonly restart = output();
  readonly speedChange = output<ReplaySpeed>();

  protected readonly SPEEDS = REPLAY_SPEEDS;
}
