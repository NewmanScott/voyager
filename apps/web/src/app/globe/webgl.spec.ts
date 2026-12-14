import { hasWebGl } from './webgl';

describe('hasWebGl (FR-27)', () => {
  it('is true when a canvas gives a WebGL context', () => {
    expect(hasWebGl(() => ({ getContext: (id: string) => (id === 'webgl' ? {} : null) }))).toBe(true);
  });

  it('is false when a canvas gives no WebGL context', () => {
    expect(hasWebGl(() => ({ getContext: () => null }))).toBe(false);
  });

  it('is false when asking for a context throws', () => {
    const throwing = () => ({
      getContext: (): unknown => {
        throw new Error('blocked');
      },
    });
    expect(hasWebGl(throwing)).toBe(false);
  });
});
