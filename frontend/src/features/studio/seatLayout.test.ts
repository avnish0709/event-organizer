import { describe, expect, it } from 'vitest'
import { sceneFixture } from './sceneFixtures'
import { calculateSeatPositions } from './seatLayout'

describe('instanced seat layout', () => {
  it('matches configured rows and aisle count for a rectangular seating region', () => {
    const region = sceneFixture().objects.find((item) => item.kind === 'seating_region')!
    expect(calculateSeatPositions(region)).toHaveLength(8 * (16 - 2))
  })

  it('raises successive auditorium rows only when an explicit row-rise assumption is supplied', () => {
    const region = sceneFixture().objects.find((item) => item.kind === 'seating_region')!
    const flat = calculateSeatPositions({ ...region, seatingLayout: { ...region.seatingLayout!, rows: 2, seatsPerRow: 2, aisleCount: 0, rowRiseM: 0 } })
    const stepped = calculateSeatPositions({ ...region, seatingLayout: { ...region.seatingLayout!, rows: 2, seatsPerRow: 2, aisleCount: 0, rowRiseM: 0.2 } })
    expect(flat[2].y).toBeCloseTo(flat[0].y)
    expect(stepped[2].y - stepped[0].y).toBeCloseTo(0.2)
  })

  it('creates a half-bowl arc for amphitheatres and a full ring for stadiums', () => {
    const region = sceneFixture().objects.find((item) => item.kind === 'seating_region')!
    const full = { ...region, shape: 'stadium_bowl' as const, seatingLayout: { ...region.seatingLayout!, pattern: 'bowl' as const, rows: 1, seatsPerRow: 8, aisleCount: 0 } }
    const half = { ...region, seatingLayout: { ...full.seatingLayout!, pattern: 'amphitheatre' as const } }
    const fullPositions = calculateSeatPositions(full)
    const halfPositions = calculateSeatPositions(half)
    expect(fullPositions).toHaveLength(8)
    expect(halfPositions).toHaveLength(8)
    expect(Math.min(...fullPositions.map((point) => point.z))).toBeLessThan(region.position.z)
    expect(Math.min(...halfPositions.map((point) => point.z))).toBeGreaterThanOrEqual(region.position.z)
  })

  it('places configured stadium tier rows between confirmed inner and assumed outer radii', () => {
    const region = sceneFixture().objects.find((item) => item.kind === 'seating_region')!
    const tier = {
      ...region, shape: 'stadium_bowl' as const, dimensions: { ...region.dimensions, x: 40, z: 36 },
      seatingLayout: { ...region.seatingLayout!, pattern: 'bowl' as const, rows: 3, seatsPerRow: 8, aisleCount: 0, innerWidthM: 20, innerLengthM: 16 },
    }
    const positions = calculateSeatPositions(tier)
    expect(positions).toHaveLength(24)
    const radii = positions.map((point) => Math.hypot(point.x - tier.position.x, point.z - tier.position.z))
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(8)
    expect(Math.max(...radii)).toBeLessThanOrEqual(20)
  })
})
