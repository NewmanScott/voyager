import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * "Show my location" (FR-24): the only thing that asks for the Viewer Location, and the line saying
 * what was found. The location is a reference, never where the Trace starts (ADR-0003).
 */
@Component({
  selector: 'app-viewer-location-control',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="viewer-location">
      <button type="button" [disabled]="locating()" (click)="locate.emit()">Show my location</button>
      <p role="status" aria-live="polite" data-testid="viewer-location-status">{{ text() ?? '' }}</p>
    </div>
  `,
  styles: `
    .viewer-location {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      align-items: center;
      margin-top: 0.5rem;
    }
    button {
      padding: 0.25rem 0.75rem;
    }
    p {
      margin: 0;
      font-size: 0.9em;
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
