/**
 * Height of the draggable strip above the terminal.
 *
 * The terminal shows whole rows, so its box almost never divides evenly by
 * the row height. Sizing the strip to the leftover keeps the row count the
 * terminal would get with `minHeight` above it, and turns the pixels that
 * would otherwise sit empty below the last row into drag area.
 */
export function dragStripHeight(
  columnHeight: number,
  rowHeight: number,
  minHeight: number,
  bottomPadding: number,
): number {
  const room = columnHeight - minHeight - bottomPadding
  if (rowHeight <= 0 || room <= 0) return minHeight
  const rows = Math.floor(room / rowHeight)
  // Half a pixel of headroom so the terminal's own floor(height / rowHeight)
  // cannot land one row short on a fractional row height.
  const leftover = columnHeight - bottomPadding - rows * rowHeight - 0.5
  return Math.max(minHeight, Math.floor(leftover))
}
