import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ClientPhase } from '../trace/trace-store';

/** Each Phase's label: the one table for both the progress list and the announcement. */
const PHASE_LABELS: Record<ClientPhase, string> = {
  idle: '',
  submitting: 'Starting the Trace',
  resolving: 'Resolving DNS',
  tracing: 'Tracing the Route',
  enriching: 'Locating Hops',
  ready: 'Ready',
  failed: 'Failed',
};

/** The Phases shown, in order, as the progress list. */
const LISTED_PHASES = ['resolving', 'tracing', 'enriching', 'ready'] as const satisfies readonly ClientPhase[];

/** The stops' short labels, for a narrow screen, where the full ones would wrap (#68). */
const SHORT_LABELS: Record<(typeof LISTED_PHASES)[number], string> = {
  resolving: 'DNS',
  tracing: 'Route',
  enriching: 'Locations',
  ready: 'Ready',
};

/** Phases that are over: announced without a trailing ellipsis. */
const SETTLED_PHASES: readonly ClientPhase[] = ['idle', 'ready', 'failed'];

/** The current Phase, shown in a list of Phases and announced to assistive technology (FR-5, FR-7). */
@Component({
  selector: 'app-phase-indicator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (phase() !== 'idle') {
      <ol class="phases" aria-hidden="true">
        @for (listed of listedPhases; track listed; let i = $index) {
          <li [class.done]="i < currentIndex()" [class.current]="i === currentIndex()">
            <span class="full">{{ phaseLabels[listed] }}</span><span class="short">{{ shortLabels[listed] }}</span>
          </li>
        }
      </ol>
    }
    <!--
      Always rendered, so screen readers announce every change to its text. Where the stops above show the
      Phase, the line would only repeat them, so it is left to assistive technology (#68).
    -->
    <p class="announcement" data-testid="phase-announcement" role="status" aria-live="polite" [class.visually-hidden]="currentIndex() !== -1">
      @if (label(); as label) {
        Phase: {{ label }}
      }
    </p>
  `,
  styles: `
    /* The Phases as one line of stops: done ones in full colour, the current one bold, later ones faint. */
    .phases {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 0.75rem;
      margin: 0.75rem 0 0;
      padding: 0;
      list-style: none;
      color: var(--faint);
      font-size: 0.75rem;
    }
    li {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    li::before {
      content: '';
      width: 0.4rem;
      height: 0.4rem;
      border: 1px solid currentColor;
      border-radius: 50%;
    }
    .done {
      color: var(--muted);
    }
    .done::before {
      background: currentColor;
    }
    .current {
      color: var(--text);
      font-weight: 600;
    }
    .current::before {
      border-color: var(--text);
      background: var(--text);
    }
    .short {
      display: none;
    }
    /* A narrow screen gets the short labels, so the four stops stay on one line (#68). */
    @media (max-width: 47.5rem) {
      .full {
        display: none;
      }
      .short {
        display: inline;
      }
    }
    .announcement {
      margin: 0.25rem 0 0;
      color: var(--muted);
      font-size: 0.8125rem;
    }
    .announcement:empty {
      margin: 0;
    }
  `,
})
export class PhaseIndicator {
  readonly phase = input.required<ClientPhase>();

  protected readonly listedPhases = LISTED_PHASES;
  protected readonly phaseLabels = PHASE_LABELS;
  protected readonly shortLabels = SHORT_LABELS;
  protected readonly label = computed(() => {
    const phase = this.phase();
    return SETTLED_PHASES.includes(phase) ? PHASE_LABELS[phase] : `${PHASE_LABELS[phase]}…`;
  });
  protected readonly currentIndex = computed(() =>
    (LISTED_PHASES as readonly ClientPhase[]).indexOf(this.phase()),
  );
}
