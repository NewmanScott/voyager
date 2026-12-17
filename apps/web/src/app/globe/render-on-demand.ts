/**
 * Frames drawn after new data before the loop may stop, however long they take (#80). three-globe
 * takes new data in on a later tick, and its HTML elements reach the page only on a frame drawn
 * after that; on software WebGL one frame can outlast the whole time asked for. With the time
 * alone, the popup test failed 14 of 20 runs on CI, and the markers test 7 of 20. A pointer or
 * camera wake asks for none: on CI, three frames after every pointer event doubled the e2e run.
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
 * latest of them is over, and at least `MIN_FRAMES` frames have been drawn since the latest new
 * data, the next frame stops the loop and stays on screen. Only a frame stops it, never a timer, so a frame is always
 * drawn once the time is over (#80).
 */
export class RenderOnDemand {
  private until: number;
  private running = true;
  private stopped = false;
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
    this.nextFrame();
  }

  /** Renders for at least `ms` from now, and the frame after: for the pointer and the camera. */
  wake(ms: number): void {
    if (this.stopped) return;
    this.until = Math.max(this.until, Date.now() + ms);
    if (!this.running) {
      this.running = true;
      this.loop.resumeAnimation();
      this.nextFrame();
    }
  }

  /** Renders for at least `ms` from now, and `MIN_FRAMES` frames: for new data on the globe. */
  wakeForNewData(ms: number): void {
    if (this.stopped) return;
    this.framesLeft = MIN_FRAMES;
    this.wake(ms);
  }

  /** The globe is gone: never render or call back again. */
  stop(): void {
    this.stopped = true;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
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
        this.running = false;
        this.loop.pauseAnimation();
        return;
      }
      this.nextFrame();
    });
  }
}
