// Which rows of a mixed list are on screen
//
// Headings take more lines than rows do, so counting entries is not enough.

export function stageWindow(
  heights: readonly number[],
  selected: number,
  budget: number,
): { readonly start: number; readonly end: number } {
  if (heights.length === 0) return { start: 0, end: 0 };
  const at = Math.max(0, Math.min(selected, heights.length - 1));
  let start = at;
  let end = at + 1;
  let used = heights[at] ?? 1;
  // Grow both ways from the row in focus, so there is always something to
  // move to in the direction of travel.
  for (;;) {
    const above = start > 0 ? (heights[start - 1] ?? 1) : null;
    const below = end < heights.length ? (heights[end] ?? 1) : null;
    const fitsAbove = above !== null && used + above <= budget;
    const fitsBelow = below !== null && used + below <= budget;
    if (!fitsAbove && !fitsBelow) return { start, end };
    if (fitsAbove && (!fitsBelow || at - start <= end - 1 - at)) {
      start -= 1;
      used += above;
    } else if (fitsBelow) {
      end += 1;
      used += below;
    }
  }
}
