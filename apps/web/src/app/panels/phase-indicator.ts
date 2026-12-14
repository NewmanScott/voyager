import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ClientPhase } from '../trace/trace-store';

const STEPS = [
  { phase: 'resolving', label: 'Resolving DNS' },
  { phase: 'tracing', label: 'Tracing the Route' },
  { phase: 'enriching', label: 'Locating Hops' },
  { phase: 'ready', label: 'Ready' },
] as const;

const LABELS: Record<ClientPhase, string> = {
  idle: '',
  submitting: 'Starting the Trace…',
  resolving: 'Resolving DNS…',
  tracing: 'Tracing the Route…',
  enriching: 'Locating Hops…',
  ready: 'Ready',
  failed: 'Failed',
};

/** The current Phase, shown as steps and announced to assistive technology (FR-5, FR-7). */
@Component({
  selector: 'app-phase-indicator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (phase() !== 'idle') {
      <ol class="steps" aria-hidden="true">
        @for (step of steps; track step.phase; let i = $index) {
          <li [class.done]="i < currentIndex()" [class.current]="i === currentIndex()">
            {{ step.label }}
          </li>
        }
      </ol>
    }
    <!-- Always rendered, so screen readers announce every change to its text. -->
    <p class="announcement" data-testid="phase-announcement" role="status" aria-live="polite">
      @if (label(); as label) {
        Phase: {{ label }}
      }
    </p>
  `,
  styles: `
    .steps {
      display: flex;
      gap: 1rem;
      padding: 0;
      list-style: none;
      color: #777;
    }
    .done {
      color: #1a1a1a;
    }
    .current {
      color: #1a1a1a;
      font-weight: 600;
    }
    .announcement {
      margin: 0.25rem 0;
    }
  `,
})
export class PhaseIndicator {
  readonly phase = input.required<ClientPhase>();

  protected readonly steps = STEPS;
  protected readonly label = computed(() => LABELS[this.phase()]);
  protected readonly currentIndex = computed(() =>
    STEPS.findIndex((step) => step.phase === this.phase()),
  );
}
