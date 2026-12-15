import { DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';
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
  /** The Viewer's speed, kept from one Replay to the next. */
  private speed: ReplaySpeed = 1;
  private frame: number | null = null;
  /** The time of the last frame counted; `null` until the first frame since playing. */
  private lastFrameMs: number | null = null;

  /** The Replay's clock; `null` when there is no Replay. */
  readonly clock = this.state.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stop();
    });
  }

  /** Starts a Replay from the Origin: paused when reduced motion is preferred (FR-23). */
  start(): void {
    this.set(startClock({ playing: !this.prefersReducedMotion(), speed: this.speed }));
  }

  /** Ends the Replay: there is no packet until the next one starts. */
  stop(): void {
    this.set(null);
  }

  togglePlaying(): void {
    const clock = this.state();
    if (clock !== null) this.set({ ...clock, playing: !clock.playing });
  }

  /** Back to the Origin, playing or paused as it was. */
  restart(): void {
    const clock = this.state();
    if (clock !== null) this.set({ ...clock, elapsedMs: 0 });
  }

  setSpeed(speed: ReplaySpeed): void {
    this.speed = speed;
    const clock = this.state();
    if (clock !== null) this.set({ ...clock, speed });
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
