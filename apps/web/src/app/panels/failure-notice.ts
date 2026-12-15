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
      margin-top: 0.75rem;
      padding: 0.6rem 0.85rem 0.75rem;
      border: 1px solid color-mix(in srgb, var(--danger) 50%, transparent);
      border-radius: 0.375rem;
      background: color-mix(in srgb, var(--danger) 10%, var(--surface));
      font-size: 0.875rem;
    }
    p {
      margin: 0 0 0.5rem;
    }
    .detail {
      color: var(--muted);
      font-size: 0.8125rem;
    }
  `,
})
export class FailureNotice {
  readonly failure = input.required<FailureExplanation>();
  readonly action = output<FailureAction>();

  protected readonly actionLabels = ACTION_LABELS;
}
