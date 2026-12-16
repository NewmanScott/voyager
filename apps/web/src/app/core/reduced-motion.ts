import { InjectionToken } from '@angular/core';

/** Whether the Viewer prefers reduced motion, asked each time it matters (FR-23, FR-45, FR-31). */
export const PREFERS_REDUCED_MOTION = new InjectionToken<() => boolean>('PREFERS_REDUCED_MOTION', {
  providedIn: 'root',
  factory: () => () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
});
