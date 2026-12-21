export type Vec3 = { x: number; y: number; z: number }
export type SceneMaterial = { color: string; roughness: number; metalness: number }
export type SceneSeatingLayout = {
  rows: number; seatsPerRow: number; aisleCount: number; rowSpacingM: number; seatSpacingM: number; rowRiseM?: number; pattern: 'rectangular' | 'bowl' | 'amphitheatre'
  innerWidthM?: number | null; innerLengthM?: number | null
}
export type SceneSourceReferences = {
  blueprintRevisionId: string | null; blueprintElementId: string | null; blueprintAssetId: string | null; blueprintPage: number | null
  photographAnalysisJobId: string | null; photographAnnotationIds: string[]
  photographArchitectureReviewRevisionId?: string | null
}
export type SceneObject = {
  objectId: string
  kind: 'ground' | 'wall' | 'pillar' | 'boundary' | 'opening' | 'roof' | 'stage' | 'seating_region' | 'venue_field' | 'audience_zone'
  label: string; position: Vec3; rotation: Vec3; dimensions: Vec3
  shape: 'box' | 'polygon' | 'line' | 'ellipse' | 'stadium_bowl' | 'seating_grid'
  footprint: Vec3[]; material: SceneMaterial; visible: boolean; locked: boolean
  seatingLayout: SceneSeatingLayout | null
  provenance: 'confirmed_blueprint' | 'project_dimensions' | 'assumed' | 'manual' | 'photo_reference'
  measurementReliability: 'verified_measurement' | 'user_provided_unverified' | 'assumed_or_estimated' | 'synthetic_test' | 'legacy_unverified' | 'manual_generated' | 'photo_annotation'
  sourceReferences: SceneSourceReferences
}
export type SceneLocks = { structure: boolean; stage: boolean; seating: boolean }
export type SceneDimensions = {
  lengthM: number; widthM: number; ceilingHeightM: number | null; sourceUnit: 'm' | 'ft'
  measurementReliability: 'user_provided_unverified' | 'assumed_or_estimated' | 'synthetic_test' | 'legacy_unverified'
}
export type VenueScene = {
  schemaVersion: '1.0'; projectId: string; sceneId: string; revisionId: string; revision: number; status: 'ready'
  sourceMode: 'confirmed_blueprint' | 'dimensions'; sourceBlueprintRevisionId: string | null
  sourcePhotographAnalysisJobId: string | null; sourcePhotographAnnotationIds: string[]; venueType: string
  sourcePhotographArchitectureReviewRevisionId?: string | null
  coordinateSystem: 'right-handed-x-right-y-up-z-plan-down'; units: 'm'; venueDimensions: SceneDimensions; expectedVisitors: number
  groundGeometry: string; objects: SceneObject[]; locks: SceneLocks; generatedSeatCount: number
  assumptions: string[]; warnings: string[]; createdAt: string; modifiedAt: string
}
export type StageInput = {
  widthM: number; depthM: number; heightM: number; positionXM: number; positionZM: number | null
  rotationYRadians: number; provenance: 'assumed' | 'user_provided_unverified'
}
export type StadiumReconstructionInput = {
  playingFieldElementId: string; outerBoundaryElementId?: string
  outerWidthM: number; outerLengthM: number; bowlDepthM: number
  tierCount: number; tierHeightM: number; sectorCount: number
  roofCanopy: boolean; floodlightTowers: boolean
}
export type SceneGenerationRequest = {
  mode: 'confirmed_blueprint' | 'dimensions'; geometryRevisionId?: string
  photographAnalysisJobId?: string; photographAnnotationIds: string[]; photographArchitectureReviewRevisionId?: string
  structureHeightM: number; structureHeightProvenance: 'assumed' | 'user_provided_unverified'
  stage: StageInput; seating: SceneSeatingLayout; supportPillarCount: number; includeStadiumTiers: boolean
  stadium?: StadiumReconstructionInput
}
export type SceneEditRequest = {
  expectedRevisionId: string; objects: SceneObject[]; locks: SceneLocks; assumptions: string[]; warnings: string[]
}
export type SceneRevision = { revisionId: string; revision: number; modifiedAt: string }
