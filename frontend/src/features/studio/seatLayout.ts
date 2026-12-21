import type { SceneObject, Vec3 } from './types'

function insidePolygon(x: number, z: number, points: SceneObject['footprint']): boolean {
  let inside = false
  const count = points.length > 1 && points[0].x === points.at(-1)?.x && points[0].z === points.at(-1)?.z ? points.length - 1 : points.length
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const a = points[i]
    const b = points[j]
    if (((a.z > z) !== (b.z > z)) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside
  }
  return inside
}

function aisleColumns(seatsPerRow: number, aisleCount: number): Set<number> {
  const skipped = new Set<number>()
  for (let aisle = 1; aisle <= aisleCount; aisle += 1) skipped.add(Math.floor(aisle * seatsPerRow / (aisleCount + 1)) - 1)
  return skipped
}

/** Positions for the same counted seat layout reported by the backend. */
export function calculateSeatPositions(region: SceneObject): Vec3[] {
  const layout = region.seatingLayout
  if (!layout || !layout.rows || !layout.seatsPerRow) return []
  const skipped = aisleColumns(layout.seatsPerRow, layout.aisleCount)
  const output: Vec3[] = []
  for (let row = 0; row < layout.rows; row += 1) {
    for (let column = 0; column < layout.seatsPerRow; column += 1) {
      if (skipped.has(column)) continue
      let x: number
      let z: number
      if (layout.pattern === 'bowl' || layout.pattern === 'amphitheatre' || region.shape === 'stadium_bowl') {
        const rowFraction = (row + 0.5) / layout.rows
        const innerWidth = layout.innerWidthM ? layout.innerWidthM / 2 : 0
        const innerLength = layout.innerLengthM ? layout.innerLengthM / 2 : 0
        const rx = layout.innerWidthM || layout.innerLengthM
          ? innerWidth + rowFraction * (region.dimensions.x / 2 - innerWidth)
          : Math.max(layout.seatSpacingM, region.dimensions.x / 2 - (layout.rows - row - 0.5) * layout.rowSpacingM)
        const rz = layout.innerWidthM || layout.innerLengthM
          ? innerLength + rowFraction * (region.dimensions.z / 2 - innerLength)
          : Math.max(layout.seatSpacingM, region.dimensions.z / 2 - (layout.rows - row - 0.5) * layout.rowSpacingM)
        const angle = (column / layout.seatsPerRow) * (layout.pattern === 'amphitheatre' ? Math.PI : Math.PI * 2)
        x = region.position.x + Math.cos(angle) * rx
        z = region.position.z + Math.sin(angle) * rz
      } else {
        x = region.position.x - layout.seatsPerRow * layout.seatSpacingM / 2 + (column + 0.5) * layout.seatSpacingM
        z = region.position.z - layout.rows * layout.rowSpacingM / 2 + (row + 0.5) * layout.rowSpacingM
        if (region.shape === 'polygon') {
          const local = { x: x - region.position.x, z: z - region.position.z }
          if (!insidePolygon(local.x, local.z, region.footprint)) continue
        }
      }
      output.push({ x, y: region.position.y + region.dimensions.y / 2 + 0.16 + row * (layout.rowRiseM ?? 0), z })
    }
  }
  return output
}

