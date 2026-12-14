import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { FailureAction, FailureExplanation } from '../trace/failure-messages';

const ACTION_LABELS: Record<FailureAction, string> = {
  retry: 'Try again',
  edit: 'Try another URL',
};

/** Why the Trace failed, and what the Viewer can do next (FR-8). */
@Component({
  selector: 'app-failure-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="failure" role="alert">
      <p>{{ failure().message }}</p>
      @if (failure().detail; as detail) {
        <p class="detail">{{ detail }}</p>
      }
      <button type="button" (click)="action.emit(failure().action)">
        {{ actionLabels[failure().action] }}
      </button>
    </div>
  `,
  styles: `
    .failure {
      border-left: 4px solid #b91c1c;
      background: #fef2f2;
      padding: 0.5rem 1rem;
    }
    .detail {
      color: #555;
      font-size: 0.9em;
    }
  `,
})
export class FailureNotice {
  readonly failure = input.required<FailureExplanation>();
  readonly action = output<FailureAction>();

  protected readonly actionLabels = ACTION_LABELS;
}
