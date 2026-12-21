import { Component, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Bounds, Grid, Line, OrbitControls, PointerLockControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { calculateSeatPositions } from './seatLayout'
import { worldToPlanSvg } from './coordinates'
import type { SceneObject, VenueScene } from './types'

type ViewProps = { scene: VenueScene; selectedId: string | null; onSelect: (id: string) => void }

function PolygonSceneObject({ item, selected, onSelect }: { item: SceneObject; selected: boolean; onSelect: () => void }) {
  const geometry = useMemo(() => {
    const points = item.footprint
    if (points.length < 3) return null
    const shape = new THREE.Shape()
    shape.moveTo(points[0].x, points[0].z)
    points.slice(1).forEach((point) => shape.lineTo(point.x, point.z))
    if (points[0].x !== points.at(-1)?.x || points[0].z !== points.at(-1)?.z) shape.closePath()
    const result = new THREE.ExtrudeGeometry(shape, { depth: item.dimensions.y, bevelEnabled: false, curveSegments: 1 })
    result.translate(0, 0, -item.dimensions.y / 2)
    return result
  }, [item.dimensions.y, item.footprint])
  if (!geometry) return null
  return <mesh geometry={geometry} position={[item.position.x, item.position.y, item.position.z]} rotation={[Math.PI / 2, item.rotation.y, 0]} onClick={(event) => { event.stopPropagation(); onSelect() }} castShadow receiveShadow><meshStandardMaterial color={selected ? '#FF6B5B' : item.material.color} roughness={item.material.roughness} metalness={item.material.metalness} side={THREE.DoubleSide} /></mesh>
}

function InstancedSeats({ item, selected, onSelect }: { item: SceneObject; selected: boolean; onSelect: () => void }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const positions = useMemo(() => calculateSeatPositions(item), [item])
  useLayoutEffect(() => {
    if (!ref.current) return
    const transform = new THREE.Object3D()
    const bowl = item.shape === 'stadium_bowl' || item.seatingLayout?.pattern === 'bowl'
    for (let index = 0; index < positions.length; index += 1) {
      const point = positions[index]
      transform.position.set(point.x, point.y, point.z)
      if (bowl) transform.rotation.y = -Math.atan2(point.z - item.position.z, point.x - item.position.x)
      else transform.rotation.y = item.rotation.y
      transform.scale.set(item.seatingLayout?.seatSpacingM ?? 0.55, 0.32, item.seatingLayout?.seatSpacingM ?? 0.55)
      transform.updateMatrix()
      ref.current.setMatrixAt(index, transform.matrix)
    }
    ref.current.count = positions.length
    ref.current.instanceMatrix.needsUpdate = true
  }, [item, positions])
  const seats = Math.max(1, positions.length)
  return <instancedMesh ref={ref} args={[undefined, undefined, seats]} onClick={(event) => { event.stopPropagation(); onSelect() }} castShadow><boxGeometry args={[1, 1, 1]} /><meshStandardMaterial color={selected ? '#FF6B5B' : '#687E91'} roughness={0.85} /></instancedMesh>
}

function RenderObject({ item, selectedId, onSelect }: { item: SceneObject; selectedId: string | null; onSelect: (id: string) => void }) {
  if (!item.visible || item.kind === 'ground') return null
  const selected = item.objectId === selectedId
  const select = () => onSelect(item.objectId)
  if (item.kind === 'boundary' && item.shape === 'line') {
    const points = item.footprint.map((point) => new THREE.Vector3(item.position.x + point.x, item.position.y + 0.1, item.position.z + point.z))
    return points.length > 1 ? <Line points={points} color={selected ? '#FF6B5B' : item.material.color} lineWidth={selected ? 4 : 2} onClick={(event) => { event.stopPropagation(); select() }} /> : null
  }
  if (item.shape === 'stadium_bowl' || item.seatingLayout && item.seatingLayout.rows > 0) {
    return <group>{item.shape === 'polygon' && <PolygonSceneObject item={item} selected={selected} onSelect={select} />}<InstancedSeats item={item} selected={selected} onSelect={select} /></group>
  }
  if (item.shape === 'polygon') return <PolygonSceneObject item={item} selected={selected} onSelect={select} />
  if (item.kind === 'venue_field' || item.shape === 'ellipse') {
    return <mesh position={[item.position.x, item.position.y, item.position.z]} scale={[item.dimensions.x, item.dimensions.y, item.dimensions.z]} onClick={(event) => { event.stopPropagation(); select() }} receiveShadow><cylinderGeometry args={[0.5, 0.5, 1, 64]} /><meshStandardMaterial color={selected ? '#FF6B5B' : item.material.color} roughness={item.material.roughness} /></mesh>
  }
  return <mesh position={[item.position.x, item.position.y, item.position.z]} rotation={[item.rotation.x, item.rotation.y, item.rotation.z]} onClick={(event) => { event.stopPropagation(); select() }} castShadow receiveShadow><boxGeometry args={[item.dimensions.x, item.dimensions.y, item.dimensions.z]} /><meshStandardMaterial color={selected ? '#FF6B5B' : item.material.color} roughness={item.material.roughness} metalness={item.material.metalness} /></mesh>
}

function WalkMovement({ active }: { active: boolean }) {
  const { camera } = useThree()
  const keys = useRef(new Set<string>())
  useEffect(() => {
    const down = (event: KeyboardEvent) => keys.current.add(event.code)
    const up = (event: KeyboardEvent) => keys.current.delete(event.code)
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])
  useFrame((_, delta) => {
    if (!active) return
    const forward = new THREE.Vector3(); camera.getWorldDirection(forward); forward.y = 0; forward.normalize()
    const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize()
    const speed = Math.min(delta, 0.05) * 4
    if (keys.current.has('KeyW')) camera.position.addScaledVector(forward, speed)
    if (keys.current.has('KeyS')) camera.position.addScaledVector(forward, -speed)
    if (keys.current.has('KeyA')) camera.position.addScaledVector(right, speed)
    if (keys.current.has('KeyD')) camera.position.addScaledVector(right, -speed)
  })
  return null
}

function SceneContents({ scene, selectedId, onSelect, cameraTarget = [0,0,0], cameraPreset }: ViewProps & { cameraTarget?: [number,number,number]; cameraPreset: string }) {
  const longest = Math.max(scene.venueDimensions.lengthM, scene.venueDimensions.widthM, scene.venueDimensions.ceilingHeightM ?? 5)
  return <>
    <color attach="background" args={['#f4ede0']} />
    <ambientLight intensity={1.35} />
    <directionalLight castShadow position={[longest * 0.45, longest * 0.8, longest * 0.35]} intensity={2.2} shadow-mapSize-width={1024} shadow-mapSize-height={1024} />
    <Grid args={[longest * 1.7, longest * 1.7]} position={[0, -0.01, 0]} cellSize={1} cellThickness={0.45} cellColor="#bdb4a7" sectionSize={5} sectionThickness={0.8} sectionColor="#817b73" fadeDistance={longest * 1.5} fadeStrength={1} infiniteGrid={false} />
    <axesHelper args={[Math.max(2, longest * 0.06)]} />
    <Bounds fit clip margin={1.18} observe><group>
      {scene.objects.filter((item) => item.kind === 'ground' && item.visible).map((ground) => <mesh key={ground.objectId} position={[ground.position.x, ground.position.y, ground.position.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[ground.dimensions.x, ground.dimensions.z]} /><meshStandardMaterial color={ground.material.color} roughness={0.95} side={THREE.DoubleSide} /></mesh>)}
      {scene.objects.filter((item) => item.kind !== 'ground').map((item) => <RenderObject key={item.objectId} item={item} selectedId={selectedId} onSelect={onSelect} />)}
    </group></Bounds>
    <WalkMovement active={cameraPreset === 'first-person'} />
    {cameraPreset === 'first-person' ? <PointerLockControls makeDefault /> : <OrbitControls makeDefault target={cameraTarget} enableDamping dampingFactor={0.08} minDistance={2} maxDistance={Math.max(20, longest * 4)} />}
  </>
}

export function TopDownPlan({ scene, selectedId, onSelect }: ViewProps) {
  const bounds = { widthM: scene.venueDimensions.widthM, lengthM: scene.venueDimensions.lengthM }
  const scale = Math.min(904 / bounds.widthM, 604 / bounds.lengthM)
  const seats = scene.objects.filter((item) => item.kind === 'seating_region' && item.visible).flatMap((item) => calculateSeatPositions(item).map((point) => ({ item, point })))
  const maxDots = 1800
  const seatSkip = Math.max(1, Math.ceil(seats.length / maxDots))
  const corner = (object: SceneObject, x: number, z: number) => ({
    x: object.position.x + Math.cos(object.rotation.y) * x + Math.sin(object.rotation.y) * z,
    z: object.position.z - Math.sin(object.rotation.y) * x + Math.cos(object.rotation.y) * z,
  })
  return <svg aria-label="2D top-down venue plan, synchronized with the 3D scene" className="h-full min-h-[440px] w-full touch-pan-y rounded-2xl bg-[#FFFAF3]" role="img" viewBox="0 0 1000 700">
    <rect x="48" y="48" width="904" height="604" rx="16" fill="#f4ede0" stroke="#ded5c8" strokeWidth="2" />
    {scene.objects.filter((item) => item.visible && item.kind !== 'ground' && item.kind !== 'seating_region').map((item) => {
      const center = worldToPlanSvg(item.position, bounds)
      const xSize = item.dimensions.x * scale
      const zSize = item.dimensions.z * scale
      const points = item.footprint
      if (item.shape === 'line' && points.length > 1) return <polyline aria-label={item.label} className="cursor-pointer" fill="none" key={item.objectId} onClick={() => onSelect(item.objectId)} points={points.map((point) => { const value = worldToPlanSvg({ x: item.position.x + point.x, z: item.position.z + point.z }, bounds); return `${value.x},${value.y}` }).join(' ')} stroke={item.objectId === selectedId ? '#FF6B5B' : item.material.color} strokeWidth={item.objectId === selectedId ? 5 : 3} />
      if (item.shape === 'polygon' && points.length >= 3) return <polygon aria-label={item.label} className="cursor-pointer" key={item.objectId} onClick={() => onSelect(item.objectId)} points={points.map((point) => { const value = worldToPlanSvg(corner(item, point.x, point.z), bounds); return `${value.x},${value.y}` }).join(' ')} fill={item.objectId === selectedId ? '#FF6B5B' : item.material.color} fillOpacity="0.85" stroke="#14213D" strokeWidth="2" />
      if (item.shape === 'ellipse' || item.shape === 'stadium_bowl') return <ellipse aria-label={item.label} className="cursor-pointer" cx={center.x} cy={center.y} key={item.objectId} onClick={() => onSelect(item.objectId)} rx={xSize / 2} ry={zSize / 2} fill={item.objectId === selectedId ? '#FF6B5B' : item.material.color} fillOpacity="0.5" stroke="#14213D" strokeWidth="2" />
      return <rect aria-label={item.label} className="cursor-pointer" fill={item.objectId === selectedId ? '#FF6B5B' : item.material.color} fillOpacity={item.kind === 'wall' ? 0.85 : 0.78} height={Math.max(4, zSize)} key={item.objectId} onClick={() => onSelect(item.objectId)} rx="2" stroke="#14213D" strokeWidth="1.5" transform={`rotate(${-item.rotation.y * 180 / Math.PI} ${center.x} ${center.y})`} width={Math.max(6, xSize)} x={center.x - xSize / 2} y={center.y - zSize / 2} />
    })}
    {seats.filter((_seat, index) => index % seatSkip === 0).map(({ item, point }, index) => { const mapped = worldToPlanSvg(point, bounds); return <circle aria-label={`Generated seat ${index + 1}`} className="cursor-pointer" cx={mapped.x} cy={mapped.y} key={`${item.objectId}:${index}`} onClick={() => onSelect(item.objectId)} r={Math.max(1.4, Math.min(3, scale * 0.12))} fill={item.objectId === selectedId ? '#FF6B5B' : '#14213D'} /> })}
    <text x="65" y="82" fill="#14213D" fontSize="16" fontWeight="700">N</text><path d="M72 90 L72 113 M72 90 L67 100 M72 90 L77 100" fill="none" stroke="#14213D" strokeWidth="2" />
    {seats.length > maxDots && <text x="500" y="675" textAnchor="middle" fill="#14213D" fontSize="12">Plan preview caps visible seat dots at {maxDots.toLocaleString()} of {seats.length.toLocaleString()} instances.</text>}
  </svg>
}

class SceneErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  render() { return this.state.failed ? <div className="grid min-h-[420px] place-items-center rounded-2xl border border-brand-border bg-brand-cream p-6 text-center text-sm text-brand-navy">WebGL could not initialize in this browser. Use the 2D plan or enable a supported graphics context.</div> : this.props.children }
}

export function VenueCanvas({ scene, selectedId, onSelect, resetKey = 0, cameraPreset = 'exterior' }: ViewProps & { resetKey?: number; cameraPreset?: 'exterior' | 'interior' | 'top' | 'audience' | 'stage-to-audience' | 'side' | 'first-person' }) {
  const longest = Math.max(scene.venueDimensions.lengthM, scene.venueDimensions.widthM)
  const stage = scene.objects.find((item) => item.kind === 'stage')
  const seating = scene.objects.find((item) => item.kind === 'seating_region' && item.visible)
  const seats = seating ? calculateSeatPositions(seating) : []
  const audienceSeat = seats[Math.floor(seats.length / 2)]
  const cameraPosition: [number,number,number] = cameraPreset === 'top' ? [0,longest*1.5,0.01]
    : cameraPreset === 'interior' ? [0,1.65,scene.venueDimensions.lengthM*0.38]
    : cameraPreset === 'first-person' ? [0,1.65,scene.venueDimensions.lengthM*0.38]
    : cameraPreset === 'stage-to-audience' && stage ? [stage.position.x,Math.max(1.6,stage.position.y),stage.position.z+stage.dimensions.z/2+0.5]
    : cameraPreset === 'side' ? [scene.venueDimensions.widthM*0.38,1.65,-scene.venueDimensions.lengthM*0.1]
    : cameraPreset === 'audience' && audienceSeat ? [audienceSeat.x,audienceSeat.y,audienceSeat.z]
    : [longest*0.8,longest*0.7,longest*0.9]
  const cameraTarget: [number,number,number] = cameraPreset === 'audience' && stage ? [stage.position.x,stage.position.y,stage.position.z]
    : cameraPreset === 'interior' || cameraPreset === 'first-person' ? [stage?.position.x ?? 0,stage?.position.y ?? 0,stage?.position.z ?? 0]
    : cameraPreset === 'stage-to-audience' ? [0,1.2,scene.venueDimensions.lengthM*0.3]
    : cameraPreset === 'side' ? [stage?.position.x ?? 0,1,stage?.position.z ?? 0] : [0,0,0]
  return <SceneErrorBoundary><Canvas key={resetKey} aria-label="Interactive 3D venue view" camera={{ position: cameraPosition, up: cameraPreset === 'top' ? [0,0,-1] : [0,1,0], fov: 42, near: 0.1, far: Math.max(1000,longest*10) }} shadows={{ type: THREE.PCFShadowMap }} dpr={[1, 1.5]} gl={{ antialias: true, powerPreference: 'low-power' }} fallback={<div className="grid min-h-[420px] place-items-center rounded-2xl bg-brand-cream p-6 text-sm text-brand-navy">WebGL is unavailable; open the 2D plan instead.</div>}><SceneContents cameraPreset={cameraPreset} cameraTarget={cameraTarget} scene={scene} selectedId={selectedId} onSelect={onSelect} /></Canvas></SceneErrorBoundary>
}
