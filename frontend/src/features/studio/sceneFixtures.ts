import type { VenueScene } from './types'

export function sceneFixture(): VenueScene {
  const groundId = 'ground-one'
  const stageId = 'stage-one'
  return {
    schemaVersion: '1.0', projectId: 'project-one', sceneId: 'scene-one', revisionId: 'revision-one', revision: 1, status: 'ready',
    sourceMode: 'dimensions', sourceBlueprintRevisionId: null, sourcePhotographAnalysisJobId: null, sourcePhotographAnnotationIds: [],
    venueType: 'auditorium', coordinateSystem: 'right-handed-x-right-y-up-z-plan-down', units: 'm',
    venueDimensions: { lengthM: 40, widthM: 30, ceilingHeightM: null, sourceUnit: 'm', measurementReliability: 'user_provided_unverified' },
    expectedVisitors: 500, groundGeometry: groundId,
    objects: [
      { objectId: groundId, kind: 'ground', label: 'Ground', position: { x: 0, y: -0.05, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, dimensions: { x: 30, y: 0.1, z: 40 }, shape: 'box', footprint: [], material: { color: '#9baf8c', roughness: 0.78, metalness: 0 }, visible: true, locked: false, seatingLayout: null, provenance: 'project_dimensions', measurementReliability: 'user_provided_unverified', sourceReferences: { blueprintRevisionId: null, blueprintElementId: null, blueprintAssetId: null, blueprintPage: null, photographAnalysisJobId: null, photographAnnotationIds: [] } },
      { objectId: stageId, kind: 'stage', label: 'Stage', position: { x: 0, y: 0.6, z: -16 }, rotation: { x: 0, y: 0, z: 0 }, dimensions: { x: 8, y: 1.2, z: 4 }, shape: 'box', footprint: [], material: { color: '#634746', roughness: 0.78, metalness: 0 }, visible: true, locked: false, seatingLayout: null, provenance: 'assumed', measurementReliability: 'assumed_or_estimated', sourceReferences: { blueprintRevisionId: null, blueprintElementId: null, blueprintAssetId: null, blueprintPage: null, photographAnalysisJobId: null, photographAnnotationIds: [] } },
      { objectId: 'seating-one', kind: 'seating_region', label: 'Seating', position: { x: 0, y: 0.15, z: 6 }, rotation: { x: 0, y: 0, z: 0 }, dimensions: { x: 8, y: 0.3, z: 6.8 }, shape: 'seating_grid', footprint: [], material: { color: '#687e91', roughness: 0.78, metalness: 0 }, visible: true, locked: false, seatingLayout: { rows: 8, seatsPerRow: 16, aisleCount: 2, rowSpacingM: 0.85, seatSpacingM: 0.55, pattern: 'rectangular' }, provenance: 'assumed', measurementReliability: 'assumed_or_estimated', sourceReferences: { blueprintRevisionId: null, blueprintElementId: null, blueprintAssetId: null, blueprintPage: null, photographAnalysisJobId: null, photographAnnotationIds: [] } },
    ],
    locks: { structure: false, stage: false, seating: false }, generatedSeatCount: 112,
    assumptions: ['Assumed stage size.'], warnings: ['Approximate.'], createdAt: '', modifiedAt: '',
  }
}
