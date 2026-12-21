export type ScreenRect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
export type BlueprintPoint = { x: number; y: number }

/** Map a point inside the currently rendered (possibly zoomed/panned) SVG bounds to source pixels. */
export function screenToBlueprintPoint(
  clientX: number,
  clientY: number,
  rect: ScreenRect,
  imageWidth: number,
  imageHeight: number,
): BlueprintPoint | null {
  if (rect.width <= 0 || rect.height <= 0 || imageWidth <= 0 || imageHeight <= 0) return null
  return {
    x: Math.max(0, Math.min(imageWidth, ((clientX - rect.left) / rect.width) * imageWidth)),
    y: Math.max(0, Math.min(imageHeight, ((clientY - rect.top) / rect.height) * imageHeight)),
  }
}
