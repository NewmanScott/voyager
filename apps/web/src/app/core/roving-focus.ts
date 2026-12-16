/**
 * Where a key moves the focus in a row with one tab stop (WAI-ARIA's roving tabindex): the arrow
 * keys to the next or previous item, Home and End to the first and last. At an end it stays, unless
 * the row wraps round. `null` for any other key.
 */
export function rovingIndex(key: string, current: number, count: number, { wrap = false } = {}): number | null {
  const last = count - 1;
  switch (key) {
    case 'ArrowRight':
      return current < last ? current + 1 : wrap ? 0 : last;
    case 'ArrowLeft':
      return current > 0 ? current - 1 : wrap ? last : 0;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}
