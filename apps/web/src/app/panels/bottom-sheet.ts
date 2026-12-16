/**
 * The bottom sheet's drag (#73, FR-28): pure, so the handle's pointer code only reads and writes the
 * page. A drag is measured in pixels upward from where the press began (negative is downward).
 */

/** How far the pointer must move before a press on the handle is a drag rather than a tap. */
const DRAG_PX = 8;
/** How far a drag must go to change the sheet's state; a shorter one lets it fall back. */
const SNAP_PX = 48;
/** The handle's own height: the sheet is never dragged shorter. */
const HANDLE_PX = 24;
/** The sheet never covers more than this share of the screen, so the globe always shows above it. */
const MAX_SHARE = 0.9;

/** Whether a press that moved the pointer `dragPx` is a drag rather than a tap. */
export function isSheetDrag(dragPx: number): boolean {
  return Math.abs(dragPx) >= DRAG_PX;
}

/** Whether the sheet is expanded once a drag of `dragPx` ends, from `expanded`. */
export function sheetExpandedAfterDrag(expanded: boolean, dragPx: number): boolean {
  if (dragPx >= SNAP_PX) return true;
  if (dragPx <= -SNAP_PX) return false;
  return expanded;
}

/** The sheet's height while it follows the pointer: `startPx` tall when the press began. */
export function sheetDragHeight(startPx: number, dragPx: number, screenPx: number): number {
  return Math.min(Math.max(startPx + dragPx, HANDLE_PX), Math.round(screenPx * MAX_SHARE));
}
