import { describe, expect, it } from 'vitest'
import { blueprintMetersToWorld, planSvgToWorld, worldToPlanSvg } from './coordinates'

describe('explicit blueprint, world and plan conversions', () => {
  it('translates confirmed metric coordinates into a centered Three.js ground plane', () => {
    expect(blueprintMetersToWorld({ x: 15, z: 28 }, { x: 10, z: 20 })).toEqual({ x: 5, y: 0, z: 8 })
  })

  it('round-trips world X/Z through the 2D plan while preserving metric scale', () => {
    const point = { x: -8.2, y: 2, z: 5.75 }
    const svg = worldToPlanSvg(point, { widthM: 60, lengthM: 40 })
    const restored = planSvgToWorld(svg, { widthM: 60, lengthM: 40 })
    expect(restored.x).toBeCloseTo(point.x)
    expect(restored.z).toBeCloseTo(point.z)
  })
})
