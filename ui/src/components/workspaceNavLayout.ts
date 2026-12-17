interface HorizontalEdges {
  left: number
  right: number
}

// Scroll only the navigation rail. A too-wide active link aligns from its left
// edge rather than moving the page or shifting focus.
export function revealNavOffset(rail: HorizontalEdges, item: HorizontalEdges) {
  if (item.left < rail.left) return item.left - rail.left
  if (item.right > rail.right) {
    return item.right - item.left > rail.right - rail.left
      ? item.left - rail.left
      : item.right - rail.right
  }
  return 0
}
