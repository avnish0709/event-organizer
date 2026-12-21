import { create } from 'zustand'
import type { SceneLocks, SceneObject, VenueScene } from './types'

type StudioState = {
  scene: VenueScene | null
  selectedObjectId: string | null
  dirty: boolean
  setScene: (scene: VenueScene) => void
  selectObject: (objectId: string | null) => void
  updateObject: (objectId: string, patch: Partial<Pick<SceneObject, 'position' | 'rotation' | 'dimensions' | 'visible' | 'label' | 'material'>>) => boolean
  addObject: (object: SceneObject) => boolean
  removeObject: (objectId: string) => boolean
  setLocks: (locks: SceneLocks) => void
  markSaved: (scene: VenueScene) => void
  clear: () => void
}

function categoryLocked(scene: VenueScene, object: SceneObject): boolean {
  if (object.locked) return true
  if (object.kind === 'stage') return scene.locks.stage
  if (object.kind === 'seating_region') return scene.locks.seating
  return scene.locks.structure
}

export const useStudioStore = create<StudioState>((set, get) => ({
  scene: null,
  selectedObjectId: null,
  dirty: false,
  setScene: (scene) => set({ scene, selectedObjectId: null, dirty: false }),
  selectObject: (selectedObjectId) => set({ selectedObjectId }),
  updateObject: (objectId, patch) => {
    const { scene } = get()
    const object = scene?.objects.find((item) => item.objectId === objectId)
    if (!scene || !object || categoryLocked(scene, object)) return false
    const geometryChanged = Boolean(patch.position || patch.rotation || patch.dimensions)
    set({ scene: { ...scene, objects: scene.objects.map((item) => item.objectId === objectId ? {
      ...item, ...patch,
      ...(geometryChanged ? { provenance: 'manual' as const, measurementReliability: 'manual_generated' as const } : {}),
    } : item) }, dirty: true })
    return true
  },
  addObject: (object) => {
    const { scene } = get()
    if (!scene || scene.objects.length >= 2000 || categoryLocked(scene, object)) return false
    set({ scene: { ...scene, objects: [...scene.objects, object] }, selectedObjectId: object.objectId, dirty: true })
    return true
  },
  removeObject: (objectId) => {
    const { scene } = get()
    const object = scene?.objects.find((item) => item.objectId === objectId)
    if (!scene || !object || object.objectId === scene.groundGeometry || categoryLocked(scene, object)) return false
    set({ scene: { ...scene, objects: scene.objects.filter((item) => item.objectId !== objectId) }, selectedObjectId: null, dirty: true })
    return true
  },
  setLocks: (locks) => {
    const { scene } = get()
    if (!scene) return
    set({ scene: { ...scene, locks }, dirty: true })
  },
  markSaved: (scene) => set({ scene, dirty: false }),
  clear: () => set({ scene: null, selectedObjectId: null, dirty: false }),
}))

