import { DestroyRef, Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { advance, startClock, type ReplayClock, type ReplaySpeed } from './replay';

/** The browser's animation frames, so tests can fire them by hand. */
export interface AnimationFrames {
  request(callback: (timeMs: number) => void): number;
  cancel(id: number): void;
}

export const ANIMATION_FRAMES = new InjectionToken<AnimationFrames>('ANIMATION_FRAMES', {
  providedIn: 'root',
  factory: () => ({
    request: (callback) => requestAnimationFrame(callback),
    cancel: (id) => {
      cancelAnimationFrame(id);
    },
  }),
});

/** Whether the Viewer prefers reduced motion, asked when a Replay starts (FR-23). */
export const PREFERS_REDUCED_MOTION = new InjectionToken<() => boolean>('PREFERS_REDUCED_MOTION', {
  providedIn: 'root',
  factory: () => () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
});

/**
 * Drives the Replay's clock from animation frames (architecture §4). Where the packet is follows from
 * the clock in the pure engine; this only keeps time, and asks for frames only while playing.
 */
@Injectable({ providedIn: 'root' })
export class ReplayPlayer {
  private readonly frames = inject(ANIMATION_FRAMES);
  private readonly prefersReducedMotion = inject(PREFERS_REDUCED_MOTION);
  private readonly state = signal<ReplayClock | null>(null);
  private frame: number | null = null;
  /** The time of the last frame counted; `null` until the first frame since playing. */
  private lastFrameMs: number | null = null;

  /** The Replay's clock, new each frame while playing; `null` when there is no Replay. */
  readonly clock = this.state.asReadonly();
  /**
   * Whether it is playing, and at what speed: what its controls show. Unlike the clock, it changes
   * only when they do, so a frame re-renders only what follows the packet (#68).
   */
  readonly controls = computed(
    () => {
      const clock = this.state();
      return clock === null ? null : { playing: clock.playing, speed: clock.speed };
    },
    { equal: (a, b) => a?.playing === b?.playing && a?.speed === b?.speed },
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stop();
    });
  }

  /** Starts a Replay from the Origin at 1×: paused when reduced motion is preferred (FR-22, FR-23). */
  start(): void {
    this.set(startClock({ playing: !this.prefersReducedMotion() }));
  }

  /** Ends the Replay: there is no packet until the next one starts. */
  stop(): void {
    this.set(null);
  }

  togglePlaying(): void {
    this.update((clock) => ({ ...clock, playing: !clock.playing }));
  }

  /** Back to the Origin, playing or paused as it was. */
  restart(): void {
    this.update((clock) => ({ ...clock, elapsedMs: 0 }));
  }

  setSpeed(speed: ReplaySpeed): void {
    this.update((clock) => ({ ...clock, speed }));
  }

  /** Changes the Replay's clock; with no Replay there is nothing to change. */
  private update(change: (clock: ReplayClock) => ReplayClock): void {
    const clock = this.state();
    if (clock !== null) this.set(change(clock));
  }

  private set(clock: ReplayClock | null): void {
    this.state.set(clock);
    const playing = clock?.playing ?? false;
    if (playing && this.frame === null) {
      this.lastFrameMs = null;
      this.frame = this.frames.request((timeMs) => {
        this.onFrame(timeMs);
      });
    } else if (!playing && this.frame !== null) {
      this.frames.cancel(this.frame);
      this.frame = null;
    }
  }

  private onFrame(timeMs: number): void {
    this.frame = null;
    const clock = this.state();
    if (clock === null) return;
    const dtMs = this.lastFrameMs === null ? 0 : timeMs - this.lastFrameMs;
    this.lastFrameMs = timeMs;
    this.frame = this.frames.request((next) => {
      this.onFrame(next);
    });
    this.state.set(advance(clock, dtMs));
  }
}
