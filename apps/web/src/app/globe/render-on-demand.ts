/**
 * How long after new data three-globe has taken it in (#80): one frame's time, well past the 1 ms
 * it needs. three-globe takes new data in on a 1 ms timer (kapsule's debounce), not when it is
 * given, and the HTML elements reach the page only on a frame drawn after that. In software WebGL a frame can outlast the whole time asked for,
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
 * loop for as long as it needs to show (a transition, a camera move, a hover check), and a timer
 * stops it once the latest of them is over. New data also needs a frame drawn once three-globe has
 * taken it in (#80): until that frame the timer leaves the loop running, and the loop stops on the
 * timer or on that frame, whichever comes later.
 * Only new data waits for a frame: on a CI runner, where each frame is slow, waiting for one after
 * every pointer and camera wake made the e2e run half as long again.
 */
export class RenderOnDemand {
  private until: number;
  private running = true;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frame: number | null = null;
  /** Runs once three-globe has taken the latest new data in. */
  private takingIn: ReturnType<typeof setTimeout> | null = null;
  /** New data that no frame has shown yet: the loop goes on until one has. */
  private dataUnshown = false;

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

  /** Renders for at least `ms` from now: for the pointer and the camera. */
  wake(ms: number): void {
    if (this.stopped) return;
    this.until = Math.max(this.until, Date.now() + ms);
    if (!this.running) {
      this.running = true;
      // globe.gl asks for its frame first, so the frame that pauses the loop runs after the render
      // that shows the data, never before it (#80).
      this.loop.resumeAnimation();
      this.nextFrame();
    }
    if (this.timer === null) this.schedule();
  }

  /** Renders for at least `ms` from now, and until a frame shows the data: for new data. */
  wakeForNewData(ms: number): void {
    if (this.stopped) return;
    this.dataUnshown = true;
    if (this.takingIn !== null) clearTimeout(this.takingIn);
    this.takingIn = setTimeout(() => {
      this.takingIn = null;
    }, TAKE_IN_MS);
    this.wake(ms);
  }

  /** The globe is gone: never render or call back again. */
  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    if (this.takingIn !== null) clearTimeout(this.takingIn);
    this.timer = null;
    this.frame = null;
    this.takingIn = null;
  }

  /** Stops the loop once the time is over, unless new data is still to be shown. */
  private schedule(): void {
    this.timer = setTimeout(
      () => {
        this.timer = null;
        if (Date.now() < this.until) {
          this.schedule();
          return;
        }
        if (!this.dataUnshown) this.pause();
      },
      Math.max(0, this.until - Date.now()),
    );
  }

  /** Calls `onFrame` on each frame, and stops the loop on the frame that shows new data, if due. */
  private nextFrame(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (!this.running || this.stopped) return;
      this.onFrame?.();
      if (this.dataUnshown && this.takingIn === null) {
        this.dataUnshown = false;
        if (Date.now() >= this.until) {
          this.pause();
          return;
        }
      }
      this.nextFrame();
    });
  }

  private pause(): void {
    this.running = false;
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.timer = null;
    this.frame = null;
    this.loop.pauseAnimation();
  }
}
