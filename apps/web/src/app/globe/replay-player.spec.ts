import { TestBed } from '@angular/core/testing';
import { effect } from '@angular/core';
import { PREFERS_REDUCED_MOTION } from '../core/reduced-motion';
import { ANIMATION_FRAMES, ReplayPlayer, type AnimationFrames } from './replay-player';

/** Frames the test fires by hand, at the times it chooses. */
class FakeFrames implements AnimationFrames {
  private next = 1;
  private readonly pending = new Map<number, (timeMs: number) => void>();

  request(callback: (timeMs: number) => void): number {
    const id = this.next++;
    this.pending.set(id, callback);
    return id;
  }

  cancel(id: number): void {
    this.pending.delete(id);
  }

  get waiting(): number {
    return this.pending.size;
  }

  /** Fires every requested frame at `timeMs`. */
  fire(timeMs: number): void {
    const callbacks = [...this.pending.values()];
    this.pending.clear();
    for (const callback of callbacks) callback(timeMs);
  }
}

function setUp({ reducedMotion = false } = {}) {
  const frames = new FakeFrames();
  TestBed.configureTestingModule({
    providers: [
      { provide: ANIMATION_FRAMES, useValue: frames },
      { provide: PREFERS_REDUCED_MOTION, useValue: () => reducedMotion },
    ],
  });
  return { frames, player: TestBed.inject(ReplayPlayer) };
}

describe('ReplayPlayer (FR-19, FR-22, FR-23)', () => {
  it('has no clock until a Replay starts', () => {
    const { player, frames } = setUp();

    expect(player.clock()).toBeNull();
    expect(frames.waiting).toBe(0);
  });

  it('plays from the Origin, counting time from its first frame', () => {
    const { player, frames } = setUp();

    player.start();
    frames.fire(1000);
    frames.fire(1016);
    frames.fire(1116);

    expect(player.clock()).toEqual({ elapsedMs: 116, speed: 1, playing: true });
  });

  it('starts paused at the Origin when reduced motion is preferred', () => {
    const { player, frames } = setUp({ reducedMotion: true });

    player.start();

    expect(player.clock()).toEqual({ elapsedMs: 0, speed: 1, playing: false });
    expect(frames.waiting).toBe(0);
  });

  it('does not count the time spent paused once resumed', () => {
    const { player, frames } = setUp();
    player.start();
    frames.fire(0);
    frames.fire(100);

    player.togglePlaying();
    frames.fire(5000);
    expect(player.clock()?.playing).toBe(false);

    player.togglePlaying();
    frames.fire(9000);
    frames.fire(9050);
    expect(player.clock()).toEqual({ elapsedMs: 150, speed: 1, playing: true });
  });

  it('counts the frames after a speed change at the new speed', () => {
    const { player, frames } = setUp();
    player.start();
    frames.fire(0);
    frames.fire(100);

    player.setSpeed(4);
    frames.fire(150);

    expect(player.clock()).toEqual({ elapsedMs: 300, speed: 4, playing: true });
  });

  it('restarts from the Origin, playing or paused as it was', () => {
    const { player, frames } = setUp();
    player.start();
    frames.fire(0);
    frames.fire(100);
    player.togglePlaying();

    player.restart();

    expect(player.clock()).toEqual({ elapsedMs: 0, speed: 1, playing: false });
  });

  it('stops and resets the Replay, so the next one starts at 1×', () => {
    const { player, frames } = setUp();
    player.start();
    player.setSpeed(0.5);

    player.stop();
    expect(player.clock()).toBeNull();
    expect(frames.waiting).toBe(0);

    player.start();
    expect(player.clock()).toEqual({ elapsedMs: 0, speed: 1, playing: true });
  });
});

describe('ReplayPlayer: what the controls read (#68 P1)', () => {
  it('says whether it is playing, and at what speed, changing only when they do, never each frame', () => {
    const { player, frames } = setUp();
    const seen: unknown[] = [];
    const watcher = TestBed.runInInjectionContext(() =>
      effect(() => {
        seen.push(player.controls());
      }),
    );
    TestBed.tick();

    player.start();
    TestBed.tick();
    for (const timeMs of [1000, 1016, 1032, 1048]) {
      frames.fire(timeMs);
      TestBed.tick();
    }
    player.setSpeed(2);
    TestBed.tick();

    expect(seen).toEqual([null, { playing: true, speed: 1 }, { playing: true, speed: 2 }]);
    watcher.destroy();
  });
});
