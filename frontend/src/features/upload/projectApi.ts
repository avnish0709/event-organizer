import type { VenueUploadRequest } from '../venues/types'

export type StoredAsset = {
  assetId: string
  purpose: 'blueprint' | 'photograph'
  filename: string
  contentType: string
  sizeBytes: number
  uploadedAt: string
}

export type StoredProject = Omit<VenueUploadRequest, 'blueprints' | 'referencePhotos'> & {
  projectId: string
  createdAt: string
  updatedAt: string
  status: 'draft' | 'uploaded'
  assets: StoredAsset[]
}

export type PixelPoint = { x: number; y: number }
export type BlueprintCandidate = {
  id: string
  kind: 'line_candidate' | 'boundary_candidate' | 'structural_candidate' | 'measurement_annotation' | 'wall' | 'boundary' | 'pillar' | 'stage' | 'seating_area' | 'opening' | 'playing_field' | 'stadium_boundary' | 'seating_bowl' | 'seating_level' | 'sector' | 'aisle' | 'entrance'
  label: string
  pixelGeometry: 'LineString' | 'Polygon'
  pixelCoordinates: PixelPoint[]
  confidence: number
  uncertaintyPixels: number
  detectionMethod: 'hough_line' | 'pdf_vector' | 'raster_contour' | 'manual'
  verificationStatus: 'unverified'
  sourceAssetId: string
  sourcePage: number
}
export type BlueprintAnalysisJob = {
  jobId: string
  projectId: string
  assetId: string
  status: 'queued' | 'processing' | 'awaiting_confirmation' | 'failed'
  pageCount: number | null
  pageNumber: number
  imageWidth: number | null
  imageHeight: number | null
  candidates: BlueprintCandidate[]
  previewUrl: string | null
  processingSteps: string[]
  error: string | null
  configurationFingerprint?: string | null
  createdAt?: string | null
  updatedAt?: string | null
  labelObservations?: { id: string; text: string; pixelBounds: PixelPoint[]; sourceAssetId: string; sourcePage: number; detectionMethod: 'pdf_text'; verificationStatus: 'unverified' }[]
}
export type GeometryElement = {
  id: string
  kind: BlueprintCandidate['kind'] | 'other'
  label: string
  geometry: 'LineString' | 'Polygon'
  coordinates: { x: number; z: number }[]
  measurements: { lengthMeters?: number; areaSquareMeters?: number }
  sourceAssetId: string
  sourcePage: number
  confidence: number
  uncertaintyMeters: number
  verificationStatus: 'confirmed' | 'corrected'
}
export type GeometryDocument = {
  schemaVersion: '1.0'
  projectId: string
  units: 'm'
  sourceAssetId: string
  sourcePage: number
  calibratedBy: 'reference_points' | 'user_dimensions'
  metersPerPixel: number
  elements: GeometryElement[]
  revisionId: string | null
  revisionNumber: number | null
  coordinateConvention: 'x-right_z-down_ground_y-up'
  calibrationReference: { mode: 'reference_points' | 'verified_segment'; firstPoint?: PixelPoint; secondPoint?: PixelPoint; distanceMeters: number; referenceElementId?: string | null; measurementReliability?: MeasurementReliability; sourceDescription?: string | null } | null
  analysisJobId: string | null
}
export type { MeasurementReliability } from './measurementReliability'
import type { MeasurementReliability } from './measurementReliability'
export type ConfirmedBlueprintCandidate = Omit<BlueprintCandidate, 'verificationStatus'> & {
  verificationStatus: 'confirmed' | 'corrected'
}
export type GeometryRevision = { revisionId: string; revisionNumber: number; createdAt: string; active: boolean }
export type StructuralGeometryKind = 'wall' | 'boundary' | 'pillar' | 'stage' | 'seating_area' | 'opening' | 'playing_field' | 'stadium_boundary' | 'seating_bowl' | 'seating_level' | 'sector' | 'aisle' | 'entrance'

export type PhotographQuality = {
  width: number; height: number; brightnessMean: number; contrastStdDev: number; laplacianVariance: number
  overexposedPercent: number; underexposedPercent: number; suitabilityScore: number; scoreKind: 'heuristic'
  orbKeypointCount: number; featureMatchingSuitability: number
  warnings: string[]; duplicateOfAssetId: string | null; duplicateSimilarity: number | null
}
export type PhotographDetection = {
  detectionId: string; sourceAssetId: string; className: string; confidence: number
  boundingBox: { x1: number; y1: number; x2: number; y2: number }; modelName: string; modelVersion: string
  reviewStatus: 'unreviewed' | 'accepted' | 'rejected' | 'edited'; correctedClassName: string | null
  confirmedBlueprintElementId: string | null
}
export type PhotographAnnotation = {
  annotationId: string; sourceAssetId: string; className: string
  boundingBox: { x1: number; y1: number; x2: number; y2: number }
  provenance: 'detector' | 'manual'; detectionId: string | null; confidence: number | null
  reviewStatus: 'accepted' | 'rejected' | 'edited' | 'manual'; confirmedBlueprintElementId: string | null
}
export type PhotographMatch = {
  pairId: string; firstAssetId: string; secondAssetId: string
  status: 'overlap_candidate' | 'insufficient_matches' | 'not_enough_overlap_evidence'
  firstKeypointCount: number; secondKeypointCount: number; filteredMatchCount: number; inlierCount: number
  inlierRatio: number; perceptualSimilarity: number; nearDuplicate: boolean; previewPath: string | null
}
export type PhotographAssetResult = {
  assetId: string; status: 'queued' | 'processing' | 'complete' | 'failed'
  sourceWidth: number | null; sourceHeight: number | null; analysisPreviewUrl: string | null
  quality: PhotographQuality | null; visualSummary?: { dominantColors: string[]; cannyEdgeDensity: number; houghLineCount: number; structuralSummaryStatus: 'heuristic_visual_features' } | null
  detections: PhotographDetection[]; processingDurationMs: number | null; error: string | null
}
export type PhotographAnalysisJob = {
  schemaVersion: '1.0'; jobId: string; projectId: string
  status: 'queued' | 'processing' | 'awaiting_review' | 'failed'
  assetResults: PhotographAssetResult[]; matches: PhotographMatch[]; annotations: PhotographAnnotation[]
  annotationRevision: number; annotationRevisionId: string | null
  modelName: string; modelVersion: string; configurationFingerprint: string; omittedPairCount: number
  error: string | null; createdAt: string; updatedAt: string
}
export type ArchitecturalObservation = {
  observationId: string; feature: 'venue_interior' | 'stage' | 'seating' | 'floor_slope' | 'aisle' | 'balcony' | 'ceiling' | 'wall' | 'pillar' | 'curtain' | 'screen' | 'lighting' | 'speaker' | 'material' | 'other'
  description: string; sourceAssetIds: string[]; evidence: string; confidence: number; uncertainty: string
  provenance: 'manual_review' | 'computer_vision_visual_summary'; reviewStatus: 'accepted' | 'rejected' | 'corrected'
}
export type ReviewedArchitectureProfile = {
  stageWidthM: number; stageDepthM: number; stageHeightM: number; stageXM: number; stageZM: number; stageShape: 'rectangular' | 'elliptical'
  seatingRows: number; seatsPerRow: number; aisleCount: number; rowSpacingM: number; seatSpacingM: number; rowRiseM: number
  tierCount: number; balconyCount: number; ceilingShape: 'flat' | 'vaulted' | 'none'
  wallColor: string; floorColor: string; stageColor: string; seatingColor: string
  observations: ArchitecturalObservation[]; viewpoints: { sourceAssetId: string; viewpoint: 'front' | 'rear' | 'side' | 'stage_facing_audience' | 'audience_facing_stage' | 'balcony' | 'exterior' | 'unknown'; reviewed: boolean }[]
  sourceAssetIds: string[]
}
export type ArchitecturalReviewRevision = { schemaVersion: '1.0'; projectId: string; jobId: string; revisionId: string; revision: number; profile: ReviewedArchitectureProfile; createdAt: string }

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000'

export class UploadApiError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message)
    this.name = 'UploadApiError'
  }
}

async function checkedJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const message = typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string'
      ? body.detail
      : `Request failed with HTTP ${response.status}.`
    throw new Error(message)
  }
  return response.json() as Promise<T>
}

export function createProject(payload: Omit<VenueUploadRequest, 'blueprints' | 'referencePhotos'>, key: string): Promise<StoredProject> {
  return fetch(`${apiBaseUrl}/api/v1/projects`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<StoredProject>)
}

export function uploadProjectFile(
  projectId: string,
  purpose: 'blueprint' | 'photograph',
  file: File,
  key: string,
  onProgress: (percent: number) => void,
): Promise<StoredAsset> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    const route = purpose === 'blueprint' ? 'blueprints' : 'photographs'
    request.open('POST', `${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/${route}`)
    request.setRequestHeader('Accept', 'application/json')
    request.setRequestHeader('Idempotency-Key', key)
    request.timeout = 120_000
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    request.onerror = () => reject(new Error('Network error while uploading this file. Check the API connection and retry.'))
    request.ontimeout = () => reject(new Error('Upload timed out. Retry this file.'))
    request.onload = () => {
      let body: unknown
      try { body = JSON.parse(request.responseText) as unknown } catch { body = null }
      if (request.status < 200 || request.status >= 300) {
        const message = typeof body === 'object' && body !== null && 'detail' in body && typeof body.detail === 'string'
          ? body.detail
          : `Upload failed with HTTP ${request.status}.`
        reject(new UploadApiError(message, request.status))
        return
      }
      if (typeof body !== 'object' || body === null || !('asset' in body)) {
        reject(new Error('The API response did not confirm a stored file.'))
        return
      }
      resolve((body as { asset: StoredAsset }).asset)
    }
    const form = new FormData()
    form.append('file', file, file.name)
    request.send(form)
  })
}

export function completeProject(projectId: string): Promise<StoredProject> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/complete`, {
    method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<StoredProject>)
}

export function getProject(projectId: string): Promise<StoredProject> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<StoredProject>)
}

export function startBlueprintAnalysis(projectId: string, assetId: string, pageNumber = 1): Promise<BlueprintAnalysisJob> {
  const query = new URLSearchParams({ pageNumber: String(pageNumber) })
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/blueprints/${encodeURIComponent(assetId)}/analysis?${query}`, {
    method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<BlueprintAnalysisJob>)
}

export function getBlueprintAnalysis(projectId: string, jobId: string): Promise<BlueprintAnalysisJob> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/analysis/${encodeURIComponent(jobId)}`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<BlueprintAnalysisJob>)
}

export async function getBlueprintAnalysisPreview(projectId: string, jobId: string): Promise<Blob> {
  const response = await fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/analysis/${encodeURIComponent(jobId)}/preview`, {
    headers: { Accept: 'image/png' }, signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`The private blueprint preview could not be loaded (HTTP ${response.status}).`)
  return response.blob()
}

export function confirmBlueprintGeometry(
  projectId: string,
  jobId: string,
  body: { confirmationId: string; analysisJobId: string; calibration: { mode?: 'reference_points' | 'verified_segment'; firstPoint?: PixelPoint; secondPoint?: PixelPoint; distanceMeters: number; referenceElementId?: string; measurementReliability?: MeasurementReliability; sourceDescription?: string }; elements: ConfirmedBlueprintCandidate[] },
): Promise<GeometryDocument> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/analysis/${encodeURIComponent(jobId)}/confirm`, {
    method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
  }).then(checkedJson<GeometryDocument>)
}

export function listGeometryRevisions(projectId: string): Promise<GeometryRevision[]> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/geometry/revisions`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<GeometryRevision[]>)
}

export function getGeometryRevision(projectId: string, revisionId: string): Promise<GeometryDocument> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/geometry/revisions/${encodeURIComponent(revisionId)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<GeometryDocument>)
}

export async function getConfirmedGeometry(projectId: string): Promise<GeometryDocument | null> {
  const response = await fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/geometry/confirmed`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  if (response.status === 404) return null
  return checkedJson<GeometryDocument>(response)
}

export function restoreGeometryRevision(projectId: string, revisionId: string): Promise<GeometryDocument> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/geometry/revisions/${encodeURIComponent(revisionId)}/restore`, { method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(checkedJson<GeometryDocument>)
}

export function startPhotographAnalysis(projectId: string, assetIds: string[]): Promise<PhotographAnalysisJob> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetIds }), signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<PhotographAnalysisJob>)
}

export async function getStoredPhotographSource(projectId: string, assetId: string): Promise<Blob> {
  const response = await fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/${encodeURIComponent(assetId)}/source`, {
    headers: { Accept: 'image/jpeg, image/png, image/webp' }, signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Stored photograph could not be loaded (HTTP ${response.status}).`)
  return response.blob()
}

export function getLatestPhotographAnalysis(projectId: string): Promise<PhotographAnalysisJob | null> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis/latest`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<PhotographAnalysisJob | null>)
}

export function getPhotographAnalysis(projectId: string, jobId: string): Promise<PhotographAnalysisJob> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis/${encodeURIComponent(jobId)}`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<PhotographAnalysisJob>)
}

export async function getPhotographAnalysisPreview(projectId: string, jobId: string, assetId: string): Promise<Blob> {
  const response = await fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis/${encodeURIComponent(jobId)}/photographs/${encodeURIComponent(assetId)}/preview`, {
    headers: { Accept: 'image/jpeg' }, signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Photograph analysis preview could not be loaded (HTTP ${response.status}).`)
  return response.blob()
}

export async function getPhotographMatchPreview(projectId: string, jobId: string, pairId: string): Promise<Blob> {
  const response = await fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis/${encodeURIComponent(jobId)}/matches/${encodeURIComponent(pairId)}/preview`, {
    headers: { Accept: 'image/jpeg' }, signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Feature-match preview could not be loaded (HTTP ${response.status}).`)
  return response.blob()
}

export function retryPhotographAnalysis(projectId: string, jobId: string): Promise<PhotographAnalysisJob> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<PhotographAnalysisJob>)
}

export function savePhotographAnnotations(projectId: string, jobId: string, requestId: string, annotations: PhotographAnnotation[]): Promise<PhotographAnalysisJob> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/analysis/${encodeURIComponent(jobId)}/annotations`, {
    method: 'PUT', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, annotations }), signal: AbortSignal.timeout(30_000),
  }).then(checkedJson<PhotographAnalysisJob>)
}

export function getLatestArchitecturalReview(projectId: string, jobId: string): Promise<ArchitecturalReviewRevision | null> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/architecture/latest?job_id=${encodeURIComponent(jobId)}`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
  }).then(checkedJson<ArchitecturalReviewRevision | null>)
}

export function saveArchitecturalReview(projectId: string, jobId: string, requestId: string, profile: ReviewedArchitectureProfile): Promise<ArchitecturalReviewRevision> {
  return fetch(`${apiBaseUrl}/api/v1/projects/${encodeURIComponent(projectId)}/photographs/architecture/reviews`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, jobId, profile }), signal: AbortSignal.timeout(30_000),
  }).then(checkedJson<ArchitecturalReviewRevision>)
}
