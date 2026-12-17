import { RenderOnDemand } from './render-on-demand';

/** Stands in for globe.gl's render loop: records whether it runs. */
class FakeLoop {
  running = true;
  readonly calls: string[] = [];
  pauseAnimation(): void {
    this.running = false;
    this.calls.push('pause');
  }
  resumeAnimation(): void {
    this.running = true;
    this.calls.push('resume');
  }
}

describe('RenderOnDemand: the globe renders only while something on it changes (#77)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets the globe settle after it starts, then stops rendering', () => {
    const loop = new FakeLoop();
    new RenderOnDemand(loop, 1000);

    vi.advanceTimersByTime(999);
    expect(loop.running).toBe(true);
    // The first frame after the time stops it (#80): fake timers draw one every 16 ms.
    vi.advanceTimersByTime(16);
    expect(loop.calls).toEqual(['pause']);
  });

  it('renders again when woken, for as long as it was asked, and stops once', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    // Its first frames (#80): fake timers draw one every 16 ms.
    vi.advanceTimersByTime(100);
    expect(loop.calls).toEqual(['pause']);

    renders.wake(600);
    expect(loop.running).toBe(true);
    vi.advanceTimersByTime(599);
    expect(loop.running).toBe(true);
    vi.advanceTimersByTime(16);
    expect(loop.calls).toEqual(['pause', 'resume', 'pause']);
  });

  it('keeps rendering until the latest of several wakes, resuming only once', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    // Its first frames (#80): fake timers draw one every 16 ms.
    vi.advanceTimersByTime(100);
    expect(loop.calls).toEqual(['pause']);

    renders.wake(1000);
    vi.advanceTimersByTime(800);
    renders.wake(300);
    renders.wake(100);
    vi.advanceTimersByTime(1099 - 800);
    expect(loop.running).toBe(true);
    vi.advanceTimersByTime(16);
    expect(loop.calls).toEqual(['pause', 'resume', 'pause']);
  });

  it('calls back on every frame while it renders, and on none once it stops', () => {
    const frames: number[] = [];
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 100, () => frames.push(Date.now()));

    vi.advanceTimersByTime(100 + 16);
    const whileRendering = frames.length;
    expect(whileRendering).toBeGreaterThan(0);
    vi.advanceTimersByTime(1000);
    expect(frames).toHaveLength(whileRendering);

    renders.wake(100);
    vi.advanceTimersByTime(100);
    expect(frames.length).toBeGreaterThan(whileRendering);
  });

  it('stops for good when the globe goes', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 1000);

    renders.stop();
    vi.advanceTimersByTime(5000);
    expect(loop.calls).toEqual([]);
    renders.wake(100);
    expect(loop.calls).toEqual([]);
  });
});

describe('RenderOnDemand on a slow device, where one frame outlasts the time asked for (#80)', () => {
  /** Frames run only when the test draws them, as when software WebGL takes seconds per frame. */
  let pending: FrameRequestCallback[] = [];
  const drawFrame = (): void => {
    const callbacks = pending;
    pending = [];
    for (const callback of callbacks) callback(Date.now());
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    pending = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => pending.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => {
      pending = [];
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('after new data, stops only on a frame drawn once three-globe has taken the data in', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    drawFrame();
    expect(loop.calls).toEqual(['pause']);

    renders.wakeForNewData(100);
    // One frame outlasts the time asked for, and the data's timer has not run yet.
    vi.setSystemTime(Date.now() + 5000);
    drawFrame();
    expect(loop.running).toBe(true);
    vi.advanceTimersByTime(16);
    drawFrame();
    expect(loop.calls).toEqual(['pause', 'resume', 'pause']);
  });

  it('after new data, draws one frame more than the time, not a few (#80)', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    drawFrame();

    renders.wakeForNewData(100);
    vi.advanceTimersByTime(5000);
    drawFrame();
    expect(loop.calls).toEqual(['pause', 'resume', 'pause']);
  });

  it('draws one more frame once the time is over, even when its frames were drawn before it', () => {
    const loop = new FakeLoop();
    new RenderOnDemand(loop, 1000);
    drawFrame();
    drawFrame();
    drawFrame();
    vi.advanceTimersByTime(1000);
    expect(loop.running).toBe(true);
    drawFrame();
    expect(loop.calls).toEqual(['pause']);
  });

  it('a pointer or camera wake asks only for its time and the frame after it', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    drawFrame();
    expect(loop.calls).toEqual(['pause']);

    renders.wake(300);
    vi.advanceTimersByTime(5000);
    expect(loop.running).toBe(true);
    drawFrame();
    expect(loop.calls).toEqual(['pause', 'resume', 'pause']);
  });

  it('a pointer wake does not let the loop stop before new data is taken in', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    drawFrame();

    renders.wakeForNewData(100);
    renders.wake(100);
    vi.setSystemTime(Date.now() + 5000);
    drawFrame();
    expect(loop.running).toBe(true);
    vi.advanceTimersByTime(16);
    drawFrame();
    expect(loop.calls).toEqual(['pause', 'resume', 'pause']);
  });

  it('takes no data in once the globe goes', () => {
    const loop = new FakeLoop();
    const renders = new RenderOnDemand(loop, 0);
    drawFrame();

    renders.wakeForNewData(100);
    renders.stop();
    vi.advanceTimersByTime(5000);
    drawFrame();
    expect(vi.getTimerCount()).toBe(0);
    expect(loop.calls).toEqual(['pause', 'resume']);
  });
});
