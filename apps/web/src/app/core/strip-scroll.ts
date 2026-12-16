/** How a sideways-scrolling strip sits: what of it is in view. */
export interface ScrollView {
  readonly scrollLeft: number;
  readonly clientWidth: number;
}

/** Which edges of a sideways-scrolling strip fade: those with items beyond them, out of view. */
export function edgeFades({ scrollLeft, clientWidth, scrollWidth }: ScrollView & { readonly scrollWidth: number }): {
  start: boolean;
  end: boolean;
} {
  // A pixel of slack: a strip scrolled to its end can stop a fraction short of it.
  return { start: scrollLeft > 1, end: scrollLeft + clientWidth < scrollWidth - 1 };
}

/**
 * Where to scroll a strip so the item from `start` to `end` (its offsets in the strip) is in view
 * with `margin` to spare, clear of the edge fade, by as little as it takes; `null` when it already is.
 */
export function revealScrollLeft(
  { start, end }: { readonly start: number; readonly end: number },
  { scrollLeft, clientWidth }: ScrollView,
  margin: number,
): number | null {
  if (start - margin < scrollLeft) return Math.max(start - margin, 0);
  if (end + margin > scrollLeft + clientWidth) return Math.max(end + margin - clientWidth, 0);
  return null;
}

/** Where a popup lines up with its chip's start, kept `inset` inside both ends of the strip. */
export function popupLeft({
  chipStart,
  hostWidth,
  popupWidth,
  inset,
}: {
  readonly chipStart: number;
  readonly hostWidth: number;
  readonly popupWidth: number;
  readonly inset: number;
}): number {
  return Math.max(inset, Math.min(chipStart, hostWidth - popupWidth - inset));
}
