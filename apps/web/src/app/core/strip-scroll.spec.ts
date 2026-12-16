import { edgeFades, popupLeft, revealScrollLeft } from './strip-scroll';

describe('edgeFades', () => {
  it('fades neither edge when everything fits', () => {
    expect(edgeFades({ scrollLeft: 0, clientWidth: 300, scrollWidth: 300 })).toEqual({ start: false, end: false });
  });

  it('fades the end while more lies beyond it, and the start once scrolled', () => {
    expect(edgeFades({ scrollLeft: 0, clientWidth: 300, scrollWidth: 900 })).toEqual({ start: false, end: true });
    expect(edgeFades({ scrollLeft: 200, clientWidth: 300, scrollWidth: 900 })).toEqual({ start: true, end: true });
    expect(edgeFades({ scrollLeft: 600, clientWidth: 300, scrollWidth: 900 })).toEqual({ start: true, end: false });
  });

  it('ignores the sub-pixel rounding of a strip scrolled to its end', () => {
    expect(edgeFades({ scrollLeft: 599.5, clientWidth: 300, scrollWidth: 900 })).toEqual({ start: true, end: false });
  });
});

describe('revealScrollLeft', () => {
  const view = { scrollLeft: 100, clientWidth: 300 };

  it('leaves the strip where it is when the item and its margin are in view', () => {
    expect(revealScrollLeft({ start: 150, end: 250 }, view, 32)).toBeNull();
  });

  it('scrolls back to an item before the view, its margin clear of the edge fade', () => {
    expect(revealScrollLeft({ start: 110, end: 200 }, view, 32)).toBe(78);
  });

  it('scrolls on to an item past the view, by as little as it takes', () => {
    expect(revealScrollLeft({ start: 380, end: 460 }, view, 32)).toBe(192);
  });

  it('never scrolls before the start', () => {
    expect(revealScrollLeft({ start: 10, end: 90 }, { scrollLeft: 30, clientWidth: 300 }, 32)).toBe(0);
  });
});

describe('popupLeft', () => {
  it('lines the popup up with the chip', () => {
    expect(popupLeft({ chipStart: 120, hostWidth: 600, popupWidth: 200, inset: 8 })).toBe(120);
  });

  it('keeps the popup inside both ends of the strip', () => {
    expect(popupLeft({ chipStart: -40, hostWidth: 600, popupWidth: 200, inset: 8 })).toBe(8);
    expect(popupLeft({ chipStart: 500, hostWidth: 600, popupWidth: 200, inset: 8 })).toBe(392);
  });
});
