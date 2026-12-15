import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * "Show my location" (FR-24): the only thing that asks for the Viewer Location, and the line saying
 * what was found. The location is a reference, never where the Trace starts (ADR-0003).
 */
@Component({
  selector: 'app-viewer-location-control',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="viewer-location" aria-labelledby="viewer-location-heading">
      <h2 id="viewer-location-heading">Your location</h2>
      <p class="hint">For reference only. The Route is measured from a Probe, not from your device.</p>
      <div class="controls">
        <button type="button" [disabled]="locating()" (click)="locate.emit()">Show my location</button>
        <p class="status" role="status" aria-live="polite" data-testid="viewer-location-status">{{ text() ?? '' }}</p>
      </div>
    </section>
  `,
  // The same panel as the Replay's controls (replay-controls.ts): heading, hint, one row of controls.
  styles: `
    .hint {
      color: #555;
      font-size: 0.9em;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 0.75rem;
      align-items: center;
    }
    button {
      padding: 0.25rem 0.75rem;
    }
    button:disabled {
      cursor: progress;
    }
    .status {
      flex: 1 1 16rem;
      margin: 0;
    }
  `,
})
export class ViewerLocationControl {
  /** What was found, or `null` before the Viewer asks. */
  readonly text = input.required<string | null>();
  /** Looking: the button waits for the answer. */
  readonly locating = input(false);
  readonly locate = output();
}
