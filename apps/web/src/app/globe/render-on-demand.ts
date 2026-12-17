/** The part of globe.gl that starts and stops its render loop. */
export interface RenderLoop {
  pauseAnimation(): unknown;
  resumeAnimation(): unknown;
}

/**
 * Runs globe.gl's render loop only while something on the globe changes (#77). globe.gl draws the
 * whole scene every animation frame, even when nothing moves; in software WebGL that alone kept
 * the page's main thread busy all the time, so every click waited seconds. Each change wakes the
 * loop for as long as it needs to show (a transition, a camera move, a hover check); once the
 * latest of them is over, the loop stops and the last frame stays on screen.
 */
export class RenderOnDemand {
  private until: number;
  private running = true;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frame: number | null = null;

  /**
   * `loop` is running when it is given: it renders for `settleMs` first. `onFrame`, if given, is
   * called on every animation frame while the loop runs, for what follows the camera outside globe.gl.
   */
  constructor(
    private readonly loop: RenderLoop,
    settleMs: number,
    private readonly onFrame?: () => void,
  ) {
    this.until = Date.now() + settleMs;
    this.schedule();
    this.nextFrame();
  }

  /** Renders for at least `ms` from now. */
  wake(ms: number): void {
    if (this.stopped) return;
    this.until = Math.max(this.until, Date.now() + ms);
    if (!this.running) {
      this.running = true;
      this.loop.resumeAnimation();
      this.nextFrame();
    }
    if (this.timer === null) this.schedule();
  }

  /** The globe is gone: never render or call back again. */
  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.timer = null;
    this.frame = null;
  }

  private schedule(): void {
    this.timer = setTimeout(
      () => {
        this.timer = null;
        if (Date.now() < this.until) {
          this.schedule();
          return;
        }
        this.running = false;
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
        this.loop.pauseAnimation();
      },
      Math.max(0, this.until - Date.now()),
    );
  }

  private nextFrame(): void {
    if (this.onFrame === undefined || this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (!this.running || this.stopped) return;
      this.onFrame?.();
      this.nextFrame();
    });
  }
}
