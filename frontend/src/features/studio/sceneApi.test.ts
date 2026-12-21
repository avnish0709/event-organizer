import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateScene, getSceneRevision, saveSceneEdit } from './sceneApi'
import { sceneFixture } from './sceneFixtures'

describe('scene API client', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends dimension generation to the project scene endpoint and returns the persisted response', async () => {
    const scene = sceneFixture()
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(scene), { status: 201, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await generateScene('project/one', {
      mode: 'dimensions', structureHeightM: 5, structureHeightProvenance: 'assumed',
      stage: { widthM: 8, depthM: 4, heightM: 1.2, positionXM: 0, positionZM: null, rotationYRadians: 0, provenance: 'assumed' },
      seating: { rows: 8, seatsPerRow: 16, aisleCount: 1, rowSpacingM: 0.85, seatSpacingM: 0.55, rowRiseM: 0, pattern: 'rectangular' }, supportPillarCount: 0, includeStadiumTiers: false, photographAnnotationIds: [],
    })
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8000/api/v1/projects/project%2Fone/scenes/generate')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ mode: 'dimensions', structureHeightM: 5 })
    expect(result.sceneId).toBe(scene.sceneId)
  })

  it('retrieves an exact scene revision and reports stale save conflicts from the API', async () => {
    const scene = sceneFixture()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(scene), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'This scene has changed since it was opened.' }), { status: 409, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getSceneRevision(scene.projectId, scene.sceneId, scene.revisionId)).resolves.toMatchObject({ revisionId: scene.revisionId })
    await expect(saveSceneEdit(scene.projectId, scene.sceneId, { expectedRevisionId: scene.revisionId, objects: scene.objects, locks: scene.locks, assumptions: scene.assumptions, warnings: scene.warnings })).rejects.toThrow('This scene has changed since it was opened.')
    expect(fetchMock.mock.calls[0][0]).toContain(`/scenes/${scene.sceneId}/revisions/${scene.revisionId}`)
    expect(fetchMock.mock.calls[1][1].method).toBe('PUT')
  })
})
