import { ChangeDetectionStrategy, Component, effect, input, linkedSignal, output } from '@angular/core';
import type { FailureAction, FailureExplanation } from '../trace/failure-messages';

const ACTION_LABELS: Record<FailureAction, string> = {
  retry: 'Try again',
  edit: 'Try another URL',
};

/**
 * Why the Trace failed, and what the Viewer can do next (FR-8). When the API asked the Viewer to
 * wait (a 429's `Retry-After`), the action counts down each second and is disabled until 0.
 */
@Component({
  selector: 'app-failure-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="failure" role="alert">
      <p>{{ failure().message }}</p>
      @if (failure().detail; as detail) {
        <p class="detail">{{ detail }}</p>
      }
      <!-- aria-live off: the alert is announced once, not again at every tick of the countdown. -->
      <button
        type="button"
        aria-live="off"
        [disabled]="secondsLeft() > 0"
        (click)="action.emit(failure().action)"
      >
        {{ actionLabels[failure().action] }}@if (secondsLeft() > 0) {
          in <span class="seconds">{{ secondsLeft() }}</span> s
        }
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
    .seconds {
      font-variant-numeric: tabular-nums;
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
  /** Seconds before the action can be taken; 0 when the API asked for no wait. */
  protected readonly secondsLeft = linkedSignal(() => this.failure().retryAfterSeconds ?? 0);

  constructor() {
    effect((onCleanup) => {
      if ((this.failure().retryAfterSeconds ?? 0) <= 0) return;
      const timer = setInterval(() => {
        this.secondsLeft.update((seconds) => Math.max(0, seconds - 1));
        if (this.secondsLeft() === 0) clearInterval(timer);
      }, 1000);
      onCleanup(() => {
        clearInterval(timer);
      });
    });
  }
}
