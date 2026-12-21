import { beforeEach, describe, expect, it } from 'vitest'
import { sceneFixture } from './sceneFixtures'
import { useStudioStore } from './studioStore'

describe('shared studio scene state', () => {
  beforeEach(() => useStudioStore.getState().clear())

  it('updates the one selected scene object and marks a transform correction as manual', () => {
    useStudioStore.getState().setScene(sceneFixture())
    expect(useStudioStore.getState().updateObject('stage-one', { position: { x: 3, y: 0.6, z: -16 } })).toBe(true)
    const stage = useStudioStore.getState().scene?.objects.find((item) => item.objectId === 'stage-one')
    expect(stage?.position.x).toBe(3)
    expect(stage?.provenance).toBe('manual')
    expect(stage?.measurementReliability).toBe('manual_generated')
    expect(stage?.sourceReferences.blueprintRevisionId).toBeNull()
    expect(useStudioStore.getState().dirty).toBe(true)
  })

  it('prevents stage edits while locked and never removes ground geometry', () => {
    useStudioStore.getState().setScene(sceneFixture())
    useStudioStore.getState().setLocks({ structure: true, stage: true, seating: true })
    expect(useStudioStore.getState().updateObject('stage-one', { visible: false })).toBe(false)
    expect(useStudioStore.getState().removeObject('ground-one')).toBe(false)
    expect(useStudioStore.getState().scene?.objects.find((item) => item.objectId === 'stage-one')?.visible).toBe(true)
  })

  it('stores manual additions and revisions replace the active in-memory scene after save', () => {
    useStudioStore.getState().setScene(sceneFixture())
    const first = useStudioStore.getState().scene!
    const object = { ...first.objects[1], objectId: 'added-wall', kind: 'wall' as const, label: 'Wall', provenance: 'manual' as const, measurementReliability: 'manual_generated' as const }
    expect(useStudioStore.getState().addObject(object)).toBe(true)
    const saved = { ...useStudioStore.getState().scene!, revision: 2, revisionId: 'revision-two' }
    useStudioStore.getState().markSaved(saved)
    expect(useStudioStore.getState().dirty).toBe(false)
    expect(useStudioStore.getState().scene?.revision).toBe(2)
  })
})
