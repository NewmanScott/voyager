import { HttpClient } from '@angular/common/http';
import { DOCUMENT, DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { API_PREFIX, VIEWER_LOCATION_ROUTE, ViewerLocation } from '@voyager/contracts';
import type { Subscription } from 'rxjs';
import { RUNTIME_CONFIG } from '../core/runtime-config';
import { fromBrowserPosition, type ViewerLocationState } from './viewer-location';

/** The one method of the browser's `Geolocation` used here, so tests can give a fake. */
export type GeolocationLike = Pick<Geolocation, 'getCurrentPosition'>;

/** The browser's geolocation, or `null` in a browser without it. */
export const GEOLOCATION = new InjectionToken<GeolocationLike | null>('GEOLOCATION', {
  providedIn: 'root',
  factory: () => inject(DOCUMENT).defaultView?.navigator.geolocation ?? null,
});

/** A coarse fix is enough once rounded to 0.1°; past this, the IP fallback is asked instead (#26). */
const GEOLOCATION_OPTIONS: PositionOptions = { enableHighAccuracy: false, timeout: 10_000, maximumAge: 0 };

/** Neither a point nor a country: nothing to show. */
function knowsNothing({ point, country }: ViewerLocation): boolean {
  return point === null && country === null;
}

/**
 * Finds the Viewer Location when the Viewer asks (FR-24): the browser's geolocation first, rounded
 * at once and kept only in a signal, never sent or stored (FR-26). When it is denied, unavailable or
 * times out, it asks `GET /viewer-location` instead (FR-25). The only part of the app that calls it.
 */
@Injectable({ providedIn: 'root' })
export class ViewerLocationService {
  private readonly geolocation = inject(GEOLOCATION);
  private readonly http = inject(HttpClient);
  private readonly config = inject(RUNTIME_CONFIG);
  private readonly destroyRef = inject(DestroyRef);

  private readonly stateSignal = signal<ViewerLocationState>({ status: 'idle' });
  readonly state = this.stateSignal.asReadonly();
  /** Counts requests, so the answer to one the Viewer has since repeated is ignored. */
  private attempt = 0;
  private fallback: Subscription | null = null;

  /** Asks again, from the browser, each time the Viewer presses "Show my location". */
  locate(): void {
    const attempt = ++this.attempt;
    this.fallback?.unsubscribe();
    this.stateSignal.set({ status: 'locating' });
    if (this.geolocation === null) {
      this.askTheApi(attempt);
      return;
    }
    this.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (this.isCurrent(attempt)) this.stateSignal.set({ status: 'located', location: fromBrowserPosition(coords) });
      },
      () => {
        if (this.isCurrent(attempt)) this.askTheApi(attempt);
      },
      GEOLOCATION_OPTIONS,
    );
  }

  /** Whether `attempt` is the latest request: the answer to one the Viewer has since repeated is ignored. */
  private isCurrent(attempt: number): boolean {
    return attempt === this.attempt;
  }

  /** The fallback: the Viewer Location from their IP, checked against the contracts. */
  private askTheApi(attempt: number): void {
    this.fallback = this.http
      .get<unknown>(`${this.config.apiBaseUrl}${API_PREFIX}${VIEWER_LOCATION_ROUTE}`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (body) => {
          if (!this.isCurrent(attempt)) return;
          const parsed = ViewerLocation.safeParse(body);
          this.stateSignal.set(
            parsed.success && !knowsNothing(parsed.data) ? { status: 'located', location: parsed.data } : { status: 'unavailable' },
          );
        },
        // A failed fallback is not a failure of the page: it only says "Location unavailable" (FR-25).
        error: () => {
          if (this.isCurrent(attempt)) this.stateSignal.set({ status: 'unavailable' });
        },
      });
  }
}
