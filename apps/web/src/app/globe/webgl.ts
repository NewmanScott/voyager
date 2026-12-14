import { DOCUMENT, InjectionToken, inject } from '@angular/core';

/** The one canvas method the check needs, so it can be given a fake. */
export interface CanvasLike {
  getContext(contextId: string): unknown;
}

/**
 * Whether the browser can draw the globe: a fresh canvas gives a WebGL context. Without one the
 * globe is replaced by a text route summary (FR-27).
 */
export function hasWebGl(createCanvas: () => CanvasLike): boolean {
  try {
    const canvas = createCanvas();
    return (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) != null;
  } catch {
    // A browser that refuses a context (blocked GPU, privacy settings) has no usable WebGL.
    return false;
  }
}

/** Whether this browser has WebGL, checked once. Tests provide the answer. */
export const WEBGL_AVAILABLE = new InjectionToken<boolean>('WEBGL_AVAILABLE', {
  providedIn: 'root',
  factory: () => {
    const document = inject(DOCUMENT);
    return hasWebGl(() => document.createElement('canvas'));
  },
});
