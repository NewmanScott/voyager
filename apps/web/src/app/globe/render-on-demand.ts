/**
 * How long after new data three-globe has taken it in (#80). globe.gl's layers take a change in on
 * a 1 ms timer (kapsule's debounce), not when it is given, and the HTML elements reach the page
 * only on a frame drawn after that. In software WebGL a frame can outlast the whole time asked for,
 * and Chrome may draw it before the timer runs: with the time alone, the popup test failed 14 of
 * 20 runs on CI, and the markers test 7 of 20.
 */
const TAKE_IN_MS = 16;

/** The part of globe.gl that starts and stops its render loop. */
export interface RenderLoop {
  pauseAnimation(): unknown;
  resumeAnimation(): unknown;
}

/**
 * Runs globe.gl's render loop only while something on the globe changes (#77). globe.gl draws the
 * whole scene every animation frame, even when nothing moves; in software WebGL that alone kept
 * the page's main thread busy all the time, so every click waited seconds. Each change wakes the
 * loop for as long as it needs to show (a transition, a camera move, a hover check); the first
 * frame drawn once the latest of them is over, and once new data is taken in, stops the loop and
 * stays on screen. Only a frame stops it, never a timer, so a frame is always drawn once the time
 * is over (#80). It asks for no more frames than that: on a CI runner, where each frame is slow,
 * three frames after every wake doubled the e2e run.
 */
export class RenderOnDemand {
  private until: number;
  private running = true;
  private stopped = false;
  private frame: number | null = null;
  /** Runs once three-globe has taken the latest new data in; the loop goes on until it has. */
  private takingIn: ReturnType<typeof setTimeout> | null = null;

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

  /** Renders for at least `ms` from now, and a frame once the data is taken in: for new data. */
  wakeForNewData(ms: number): void {
    if (this.stopped) return;
    if (this.takingIn !== null) clearTimeout(this.takingIn);
    this.takingIn = setTimeout(() => {
      this.takingIn = null;
    }, TAKE_IN_MS);
    this.wake(ms);
  }

  /** The globe is gone: never render or call back again. */
  stop(): void {
    this.stopped = true;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    if (this.takingIn !== null) clearTimeout(this.takingIn);
    this.frame = null;
    this.takingIn = null;
  }

  /** Calls `onFrame` on each frame, and stops the loop on the first frame that is due to. */
  private nextFrame(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (!this.running || this.stopped) return;
      this.onFrame?.();
      if (this.takingIn === null && Date.now() >= this.until) {
        this.running = false;
        this.loop.pauseAnimation();
        return;
      }
      this.nextFrame();
    });
  }
}
