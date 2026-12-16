import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { NgxStarrySkyComponent } from '@omnedia/ngx-starry-sky';

/** How long the window must stop resizing before the stars are scattered again (ms). */
const RESIZE_SETTLE_MS = 250;

/**
 * The space behind the globe (FR-47): a still field of faint stars from NGXUI's starry sky, drawn
 * through the globe's clear background. Decoration only, so assistive technology never meets it.
 * It never moves, whatever the motion setting: no twinkle and no shooting stars, as the Viewer reads
 * beside it.
 *
 * The starry sky scatters its stars once, over the size it first had, and needs IntersectionObserver
 * (it calls it unguarded). So it is drawn again once a resize settles, and without
 * IntersectionObserver the space stays plain.
 */
@Component({
  selector: 'app-space-backdrop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgxStarrySkyComponent],
  host: { 'aria-hidden': 'true', '(window:resize)': 'onResize()' },
  template: `
    @if (canDraw) {
      @for (sky of sky(); track sky) {
        <om-starry-sky
          skyColor="var(--bg)"
          [disableShootingStars]="true"
          [starsBackgroundConfig]="STILL_STARS"
        />
      }
    }
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      display: block;
      pointer-events: none;
    }
    om-starry-sky {
      display: block;
      height: 100%;
    }
  `,
})
export class SpaceBackdrop {
  protected readonly canDraw = typeof IntersectionObserver !== 'undefined';
  protected readonly STILL_STARS = { allStarsTwinkle: false, twinkleProbability: 0, starDensity: 0.00012 };
  /** One sky at a time; a new one after each resize. */
  protected readonly sky = signal([0]);

  private settle: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.settle);
    });
  }

  protected onResize(): void {
    clearTimeout(this.settle);
    this.settle = setTimeout(() => {
      this.sky.update(([generation = 0]) => [generation + 1]);
    }, RESIZE_SETTLE_MS);
  }
}
