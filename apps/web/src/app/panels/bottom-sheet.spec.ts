import { isSheetDrag, sheetDragHeight, sheetExpandedAfterDrag } from './bottom-sheet';

describe('dragging the bottom sheet by its handle (#73)', () => {
  it('counts a press that moves a few pixels as a tap, and one that moves further as a drag', () => {
    expect(isSheetDrag(0)).toBe(false);
    expect(isSheetDrag(-7)).toBe(false);
    expect(isSheetDrag(7)).toBe(false);
    expect(isSheetDrag(8)).toBe(true);
    expect(isSheetDrag(-8)).toBe(true);
  });

  it('expands a collapsed sheet dragged up far enough, and leaves it collapsed after a short drag', () => {
    expect(sheetExpandedAfterDrag(false, 48)).toBe(true);
    expect(sheetExpandedAfterDrag(false, 47)).toBe(false);
    expect(sheetExpandedAfterDrag(false, -100)).toBe(false);
  });

  it('collapses an expanded sheet dragged down far enough, and leaves it expanded after a short drag', () => {
    expect(sheetExpandedAfterDrag(true, -48)).toBe(false);
    expect(sheetExpandedAfterDrag(true, -47)).toBe(true);
    expect(sheetExpandedAfterDrag(true, 100)).toBe(true);
  });

  it('follows the pointer, never shorter than the handle nor taller than nine tenths of the screen', () => {
    expect(sheetDragHeight(200, 100, 800)).toBe(300);
    expect(sheetDragHeight(200, -50, 800)).toBe(150);
    expect(sheetDragHeight(200, -500, 800)).toBe(24);
    expect(sheetDragHeight(500, 400, 800)).toBe(720);
  });
});
