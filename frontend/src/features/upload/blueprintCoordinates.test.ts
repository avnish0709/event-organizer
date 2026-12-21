import { describe, expect, it } from 'vitest'
import { screenToBlueprintPoint } from './blueprintCoordinates'

describe('screenToBlueprintPoint', () => {
  it.each([320, 360, 375, 390, 400, 412, 430, 768, 1024, 1280, 1920])('maps source coordinates at viewport width %i, including a translated and zoomed SVG rect', (viewportWidth) => {
    const scale = Math.max(0.45, Math.min(viewportWidth / 400, 2.4))
    const rect = { left: 31, top: 127, width: 300 * scale, height: 200 * scale }
    const point = screenToBlueprintPoint(rect.left + rect.width * 0.37, rect.top + rect.height * 0.62, rect, 900, 600)
    expect(point?.x).toBeCloseTo(333)
    expect(point?.y).toBeCloseTo(372)
  })

  it('clamps touch or pointer coordinates to the original image and rejects zero-sized bounds', () => {
    expect(screenToBlueprintPoint(0, 0, { left: 10, top: 20, width: 200, height: 100 }, 1000, 500)).toEqual({ x: 0, y: 0 })
    expect(screenToBlueprintPoint(300, 200, { left: 10, top: 20, width: 200, height: 100 }, 1000, 500)).toEqual({ x: 1000, y: 500 })
    expect(screenToBlueprintPoint(10, 20, { left: 10, top: 20, width: 0, height: 100 }, 1000, 500)).toBeNull()
  })
})
