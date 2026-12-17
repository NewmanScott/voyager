/**
 * Frames drawn after a wake before the loop may stop, however long they take (#80). three-globe
 * takes new data in on a later tick, and its HTML elements reach the page only on a frame drawn
 * after that; on software WebGL one frame can outlast the whole time asked for. With the time
 * alone, the popup test failed 14 of 20 runs on CI, and the markers test 7 of 20.
 */
const MIN_FRAMES = 3;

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
 * latest of them is over, and at least `MIN_FRAMES` frames have been drawn since it, the loop
 * stops and the last frame stays on screen.
 */
export class RenderOnDemand {
  private until: number;
  private running = true;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frame: number | null = null;
  /** Frames still to draw before the loop may stop. */
  private framesLeft = MIN_FRAMES;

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
    this.framesLeft = MIN_FRAMES;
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
        // Frames still to draw: the last of them stops the loop.
        if (this.framesLeft === 0) this.pause();
      },
      Math.max(0, this.until - Date.now()),
    );
  }

  private pause(): void {
    if (!this.running) return;
    this.running = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.loop.pauseAnimation();
  }

  /** Counts the frames drawn, calls `onFrame` on each, and stops the loop once it is due. */
  private nextFrame(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (!this.running || this.stopped) return;
      this.framesLeft = Math.max(0, this.framesLeft - 1);
      this.onFrame?.();
      if (this.framesLeft === 0 && Date.now() >= this.until) {
        this.pause();
        return;
      }
      this.nextFrame();
    });
  }
}
