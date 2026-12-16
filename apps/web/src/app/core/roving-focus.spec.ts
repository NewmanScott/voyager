import { rovingIndex } from './roving-focus';

describe('rovingIndex', () => {
  it('moves with the arrow keys, Home and End', () => {
    expect(rovingIndex('ArrowRight', 1, 4)).toBe(2);
    expect(rovingIndex('ArrowLeft', 1, 4)).toBe(0);
    expect(rovingIndex('Home', 2, 4)).toBe(0);
    expect(rovingIndex('End', 0, 4)).toBe(3);
  });

  it('stops at the ends, unless asked to wrap round', () => {
    expect(rovingIndex('ArrowRight', 3, 4)).toBe(3);
    expect(rovingIndex('ArrowLeft', 0, 4)).toBe(0);
    expect(rovingIndex('ArrowRight', 3, 4, { wrap: true })).toBe(0);
    expect(rovingIndex('ArrowLeft', 0, 4, { wrap: true })).toBe(3);
  });

  it('has no move for any other key', () => {
    expect(rovingIndex('Enter', 1, 4)).toBeNull();
    expect(rovingIndex('ArrowDown', 1, 4)).toBeNull();
  });
});
