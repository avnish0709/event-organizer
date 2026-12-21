import type { Vec3 } from './types'

export type PlanBounds = { widthM: number; lengthM: number }
export type SvgPoint = { x: number; y: number }
const SVG_WIDTH = 1000
const SVG_HEIGHT = 700
const PADDING = 48

export function blueprintMetersToWorld(point: { x: number; z: number }, planCenter: { x: number; z: number }): Vec3 {
  return { x: point.x - planCenter.x, y: 0, z: point.z - planCenter.z }
}

export function worldToPlanSvg(point: Pick<Vec3, 'x' | 'z'>, bounds: PlanBounds): SvgPoint {
  const availableWidth = SVG_WIDTH - PADDING * 2
  const availableHeight = SVG_HEIGHT - PADDING * 2
  const scale = Math.min(availableWidth / bounds.widthM, availableHeight / bounds.lengthM)
  return { x: SVG_WIDTH / 2 + point.x * scale, y: SVG_HEIGHT / 2 + point.z * scale }
}

export function planSvgToWorld(point: SvgPoint, bounds: PlanBounds): Pick<Vec3, 'x' | 'z'> {
  const availableWidth = SVG_WIDTH - PADDING * 2
  const availableHeight = SVG_HEIGHT - PADDING * 2
  const scale = Math.min(availableWidth / bounds.widthM, availableHeight / bounds.lengthM)
  return { x: (point.x - SVG_WIDTH / 2) / scale, z: (point.y - SVG_HEIGHT / 2) / scale }
}
