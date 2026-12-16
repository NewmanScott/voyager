import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, viewChild } from '@angular/core';

/** How long the window must stop resizing before the stars are scattered again (ms). */
const RESIZE_SETTLE_MS = 250;
/** Stars per square CSS pixel: about a hundred on a desktop screen. */
const STAR_DENSITY = 0.00012;
/** Each star's radius, in CSS pixels. */
const STAR_RADIUS = 0.5;

/** One still star, in CSS pixels from the top left, and how bright it is (0 to 1). */
export interface Star {
  readonly x: number;
  readonly y: number;
  readonly opacity: number;
}

/** Stars scattered over a `width` × `height` area at `density` per square pixel, half- to fully bright. */
export function scatterStars(width: number, height: number, density: number, random: () => number): Star[] {
  const count = Math.floor(width * height * density);
  return Array.from({ length: count }, () => ({ x: random() * width, y: random() * height, opacity: 0.5 + random() * 0.5 }));
}

/**
 * The space behind the globe (FR-45): a still field of faint stars, drawn through the globe's clear
 * background. Decoration only, so assistive technology never meets it. Drawn once onto a canvas, and
 * again only once a resize settles: it never moves and asks for no animation frames, so once drawn it
 * costs nothing (#68).
 */
@Component({
  selector: 'app-space-backdrop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '(window:resize)': 'onResize()' },
  template: `<canvas #sky></canvas>`,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      display: block;
      pointer-events: none;
    }
    canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
  `,
})
export class SpaceBackdrop {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly sky = viewChild.required<ElementRef<HTMLCanvasElement>>('sky');
  private settle: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    afterNextRender(() => {
      this.draw();
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.settle);
    });
  }

  protected onResize(): void {
    clearTimeout(this.settle);
    this.settle = setTimeout(() => {
      this.draw();
    }, RESIZE_SETTLE_MS);
  }

  /** Scatters the stars over the space as it is now, sharp on a high-density screen. */
  private draw(): void {
    const canvas = this.sky().nativeElement;
    const context = canvas.getContext('2d');
    if (context === null) return;
    const { clientWidth: width, clientHeight: height } = this.host.nativeElement;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const star of scatterStars(width, height, STAR_DENSITY, Math.random)) {
      context.beginPath();
      context.arc(star.x, star.y, STAR_RADIUS, 0, Math.PI * 2);
      context.fillStyle = `rgba(255, 255, 255, ${star.opacity.toFixed(2)})`;
      context.fill();
    }
  }
}
