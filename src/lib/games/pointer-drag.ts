/**
 * Shared pointer-based hit-testing helper for card drag-and-drop.
 * Works uniformly for mouse, pen, and touch input, including inside native Fullscreen.
 */
export function findDropTargetAt(
  clientX: number,
  clientY: number,
  attr = "data-drop-target",
): string | null {
  if (typeof document === "undefined") return null;
  const elements = document.elementsFromPoint(clientX, clientY);
  for (const el of elements) {
    const match = (el as HTMLElement).closest?.(`[${attr}]`);
    if (match) {
      const val = match.getAttribute(attr);
      if (val) return val;
    }
  }
  return null;
}

export const DRAG_THRESHOLD_PX = 6;
