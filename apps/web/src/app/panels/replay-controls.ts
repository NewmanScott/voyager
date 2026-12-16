import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { REPLAY_SPEEDS, type ReplaySpeed } from '../globe/replay';

/** What the Replay is: measured round-trip times replayed, never captured packets (principle 3). */
export const REPLAY_HINT = 'A replay of measured round-trip times, not live packets.';

/**
 * The Replay's controls (FR-22), at the Hop strip's left end (FR-44): play or pause, restart, and
 * the speed. It says what the animation is: measured round-trip times replayed, never captured
 * packets (principle 3). Native buttons and a native select, so every control works from the
 * keyboard and is named for assistive technology; the hint describing play/pause shows in the globe's
 * caption (#68).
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
        <!-- #68: one compact native select, so the keyboard and assistive technology know it at once. -->
        <label class="visually-hidden" for="replay-speed">Speed</label>
        <select id="replay-speed" class="speed" (change)="onSpeed($event)">
          @for (option of SPEEDS; track option) {
            <option [value]="option" [selected]="option === speed()">{{ option }}×</option>
          }
        </select>
      </div>
      <!-- Described here for assistive technology; the page shows it beside "Locations are approximate." (#68). -->
      <p id="replay-hint" class="visually-hidden">{{ HINT }}</p>
    </section>
  `,
  styles: `
    /* FR-44: compact, at the Hop strip's left end: one row of controls, its hint in the globe's caption (#68). */
    .controls {
      display: flex;
      gap: 0.375rem;
      align-items: center;
      font-size: 0.75rem;
    }
    /* Square, drawn controls at the page's button size: the same playing or paused, so the row never shifts. */
    .icon {
      display: inline-grid;
      place-items: center;
      width: 2.25rem;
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
    .speed {
      min-height: 2.25rem;
      padding: 0 0.375rem;
      border: 1px solid var(--line);
      border-radius: 0.375rem;
      background: var(--raised);
      color: var(--text);
      font: inherit;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
    }
    .speed:hover {
      border-color: var(--faint);
    }
    /*
     * #73: on a narrow screen, where the strip sits above the bottom sheet, only play/pause shows. The
     * hint still describes it for assistive technology; About & privacy says the same for everyone.
     */
    @media (max-width: 47.5rem) {
      .restart,
      .speed {
        display: none;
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
  protected readonly HINT = REPLAY_HINT;

  protected onSpeed(event: Event): void {
    const speed = REPLAY_SPEEDS.find((option) => String(option) === (event.target as HTMLSelectElement).value);
    if (speed !== undefined) this.speedChange.emit(speed);
  }
}
