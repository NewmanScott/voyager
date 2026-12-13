import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { API_PREFIX, HEALTH_ROUTE, HealthResponse } from '@voyager/contracts';
import { defer, map, retry, timeout } from 'rxjs';
import { RUNTIME_CONFIG } from './runtime-config';

/** Pause between health attempts while the API wakes from a cold start (about a minute, NFR-2). */
export const HEALTH_RETRY_DELAY_MS = new InjectionToken<number>('HEALTH_RETRY_DELAY_MS', {
  factory: () => 3000,
});

/** A single attempt may hang while Render spins the service up; give up and retry after this. */
const ATTEMPT_TIMEOUT_MS = 20_000;

export type WarmupState = { status: 'waking' } | { status: 'ready'; version: string };

/** Calls `GET /api/v1/health` after the page loads and retries until it succeeds (FR-4). */
@Injectable({ providedIn: 'root' })
export class HealthWarmup {
  private readonly http = inject(HttpClient);
  private readonly config = inject(RUNTIME_CONFIG);
  private readonly retryDelayMs = inject(HEALTH_RETRY_DELAY_MS);
  private readonly destroyRef = inject(DestroyRef);

  private readonly stateSignal = signal<WarmupState>({ status: 'waking' });
  readonly state = this.stateSignal.asReadonly();

  private started = false;

  start(): void {
    if (this.started) return;
    this.started = true;

    defer(() => this.http.get<unknown>(`${this.config.apiBaseUrl}${API_PREFIX}${HEALTH_ROUTE}`))
      .pipe(
        timeout(ATTEMPT_TIMEOUT_MS),
        map((body) => HealthResponse.parse(body)),
        retry({ delay: this.retryDelayMs }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((health) => {
        this.stateSignal.set({ status: 'ready', version: health.version });
      });
  }
}
