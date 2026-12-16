import { render } from '@testing-library/angular';
import { SpaceBackdrop, scatterStars } from './space-backdrop';

describe('scatterStars (FR-45)', () => {
  it('scatters stars over the area at the density asked for, each inside it', () => {
    const stars = scatterStars(1000, 500, 0.0001, () => 0.5);

    expect(stars).toHaveLength(50);
    for (const star of stars) {
      expect(star.x).toBe(500);
      expect(star.y).toBe(250);
      expect(star.opacity).toBe(0.75);
    }
  });

  it('scatters none over an area with no size', () => {
    expect(scatterStars(0, 500, 0.0001, Math.random)).toEqual([]);
  });
});

describe('SpaceBackdrop (FR-45)', () => {
  /** A 2D context that counts the stars drawn on it. */
  function fakeContext() {
    return { drawn: 0, clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill() { this.drawn++; }, fillStyle: '', setTransform: vi.fn() };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('draws its stars once and then costs nothing: it never asks for an animation frame (#68 P1)', async () => {
    const context = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    // The starry sky it replaced drew again every frame while in view.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
        observe(): void {
          this.callback([{ isIntersecting: true }]);
        }
        disconnect(): void {
          /* nothing to stop */
        }
      },
    );
    const { container } = await render(SpaceBackdrop);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const drawn = context.drawn;
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(drawn).toBeGreaterThan(0);
    expect(context.drawn).toBe(drawn);
    expect(frames).not.toHaveBeenCalled();
    expect(container.getAttribute('aria-hidden')).toBe('true');
  });
});
