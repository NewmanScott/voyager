import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HealthWarmup } from './core/health-warmup';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly warmup = inject(HealthWarmup);

  private readonly state = this.warmup.state;
  protected readonly version = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.version : null;
  });
  protected readonly ready = computed(() => this.version() !== null);

  constructor() {
    this.warmup.start();
  }

  protected onSubmit(event: Event): void {
    // Starting a Trace arrives with the Trace endpoints (M3); the skeleton only proves the wiring.
    event.preventDefault();
  }
}
