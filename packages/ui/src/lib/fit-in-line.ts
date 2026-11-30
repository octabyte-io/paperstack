/** The sizes, in pixels, of a row of items that never wraps, as measured in the browser. */
export interface LineSizes {
  /** Each item's width, in order. */
  widths: readonly number[];
  /** The row's width. */
  room: number;
  /** The width of the "more" item standing for the items that don't fit. */
  moreWidth: number;
  /** The space between two items. */
  gap: number;
}

/** Width of the first `count` items side by side. */
const widthOf = (widths: readonly number[], count: number, gap: number): number =>
  widths.slice(0, count).reduce((total, width) => total + width, 0) + gap * Math.max(count - 1, 0);

/**
 * How many items of a row show: all of them when they fit, otherwise as many as fit with room left
 * for the "more" item, but never fewer than the first `kept`.
 */
export function howManyFit({ widths, room, moreWidth, gap }: LineSizes, kept = 0): number {
  if (widthOf(widths, widths.length, gap) <= room) return widths.length;
  let count = widths.length - 1;
  while (count > kept && widthOf(widths, count, gap) + gap + moreWidth > room) count -= 1;
  return count;
}
