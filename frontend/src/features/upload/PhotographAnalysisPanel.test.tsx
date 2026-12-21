import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PhotographAssetResult } from './projectApi'
import { PhotographAnalysisPanel } from './PhotographAnalysisPanel'

const api = vi.hoisted(() => ({
  getConfirmedGeometry: vi.fn(), getLatestPhotographAnalysis: vi.fn(), getPhotographAnalysis: vi.fn(),
  getPhotographAnalysisPreview: vi.fn(), getPhotographMatchPreview: vi.fn(), getStoredPhotographSource: vi.fn(),
  retryPhotographAnalysis: vi.fn(), savePhotographAnnotations: vi.fn(), startPhotographAnalysis: vi.fn(),
}))
vi.mock('./projectApi', () => api)

const assets = [
  { assetId: 'photo-one', purpose: 'photograph' as const, filename: 'front angle.jpg', contentType: 'image/jpeg', sizeBytes: 64000, uploadedAt: '' },
  { assetId: 'photo-two', purpose: 'photograph' as const, filename: 'rear angle.jpg', contentType: 'image/jpeg', sizeBytes: 72000, uploadedAt: '' },
]
const result = (assetId: string, detections: PhotographAssetResult['detections'] = []): PhotographAssetResult => ({
  assetId, status: 'complete' as const, sourceWidth: 2000, sourceHeight: 1000, analysisPreviewUrl: '/preview',
  quality: { width: 2000, height: 1000, brightnessMean: 121, contrastStdDev: 62, laplacianVariance: 180, overexposedPercent: 1, underexposedPercent: 2, suitabilityScore: 0.81, scoreKind: 'heuristic' as const, orbKeypointCount: 312, featureMatchingSuitability: 0.78, warnings: [], duplicateOfAssetId: null, duplicateSimilarity: null },
  detections, processingDurationMs: 127, error: null,
})
const completeJob = {
  schemaVersion: '1.0' as const, jobId: 'job-one', projectId: 'project-one', status: 'awaiting_review' as const,
  assetResults: [result('photo-one', [{ detectionId: 'detect-one', sourceAssetId: 'photo-one', className: 'chair', confidence: 0.84, boundingBox: { x1: 20, y1: 30, x2: 100, y2: 160 }, modelName: 'torchvision-ssdlite320-mobilenet-v3-large-coco', modelVersion: 'torchvision-0.25.0/COCO_V1', reviewStatus: 'unreviewed' as const, correctedClassName: null, confirmedBlueprintElementId: null }]), result('photo-two')],
  matches: [{ pairId: 'pair-one', firstAssetId: 'photo-one', secondAssetId: 'photo-two', status: 'overlap_candidate' as const, firstKeypointCount: 330, secondKeypointCount: 300, filteredMatchCount: 42, inlierCount: 27, inlierRatio: 0.09, perceptualSimilarity: 0.8, nearDuplicate: false, previewPath: 'matches/pair-one.jpg' }],
  annotations: [], annotationRevision: 0, annotationRevisionId: null, modelName: 'torchvision-ssdlite320-mobilenet-v3-large-coco', modelVersion: 'torchvision-0.25.0/COCO_V1', configurationFingerprint: 'fingerprint', omittedPairCount: 0, error: null, createdAt: '', updatedAt: '',
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  api.getLatestPhotographAnalysis.mockResolvedValue(null)
  api.getConfirmedGeometry.mockResolvedValue(null)
  api.getStoredPhotographSource.mockResolvedValue(new Blob(['image'], { type: 'image/jpeg' }))
  api.getPhotographAnalysisPreview.mockResolvedValue(new Blob(['analysis preview'], { type: 'image/jpeg' }))
  api.getPhotographMatchPreview.mockResolvedValue(new Blob(['match preview'], { type: 'image/jpeg' }))
  api.startPhotographAnalysis.mockResolvedValue(completeJob)
  api.savePhotographAnnotations.mockImplementation(async (_project, _job, _request, annotations) => ({ ...completeJob, annotations, annotationRevision: 1 }))
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => `blob:preview-${Math.random()}`) })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
})

describe('photograph analysis review', () => {
  it('treats missing confirmed geometry as a normal photo-only state and exposes manual architectural labels', async () => {
    const user = userEvent.setup()
    render(<PhotographAnalysisPanel projectId="project-one" photographs={assets} blueprints={[]} />)
    await waitFor(() => expect(api.getConfirmedGeometry).toHaveBeenCalledOnce())
    await user.click(screen.getByRole('button', { name: 'Analyze photographs' }))
    expect(await screen.findByLabelText('Manual photograph evidence label')).toBeInTheDocument()
    expect(screen.getByText(/no blueprint is required/i)).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Manual photograph evidence label'), 'Roof or ceiling')
    expect(screen.getByLabelText('Manual photograph evidence label')).toHaveValue('Roof or ceiling')
  })

  it('starts actual-project analysis, shows quality and source boxes, reviews detections, and persists annotations', async () => {
    const user = userEvent.setup()
    render(<PhotographAnalysisPanel projectId="project-one" photographs={assets} blueprints={[]} />)
    await user.click(await screen.findByRole('button', { name: 'Analyze photographs' }))
    expect(await screen.findByText('chair · 84% model confidence')).toBeInTheDocument()
    expect(screen.getByText(/Heuristic 81%/)).toBeInTheDocument()
    expect(screen.getByText(/ORB found 312 keypoints/)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Photograph source with object detection overlay/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Accept chair' }))
    await user.click(screen.getByRole('button', { name: 'Save reviewed annotations privately' }))
    await waitFor(() => expect(api.savePhotographAnnotations).toHaveBeenCalledOnce())
    expect(api.savePhotographAnnotations).toHaveBeenCalledWith('project-one', 'job-one', expect.any(String), [expect.objectContaining({ provenance: 'detector', reviewStatus: 'accepted', sourceAssetId: 'photo-one' })])
    expect(await screen.findByRole('status')).toHaveTextContent('Review saved privately (revision 1)')
    await user.click(screen.getByRole('button', { name: 'Show matches (1)' }))
    await user.click(screen.getByRole('button', { name: 'Load visual match preview' }))
    expect(await screen.findByRole('img', { name: 'OpenCV feature correspondences between two photographs' })).toBeInTheDocument()
  })

  it('restores persisted annotations and retries a failed photograph job', async () => {
    const failedJob = { ...completeJob, status: 'failed' as const, assetResults: [result('photo-one')].map((item) => ({ ...item, status: 'failed' as const, error: 'Temporary model error' })) }
    api.getLatestPhotographAnalysis.mockResolvedValue(failedJob)
    api.retryPhotographAnalysis.mockResolvedValue(completeJob)
    const user = userEvent.setup()
    render(<PhotographAnalysisPanel projectId="project-one" photographs={assets} blueprints={[]} />)
    await user.click(await screen.findByRole('button', { name: 'Retry failed photos' }))
    await waitFor(() => expect(api.retryPhotographAnalysis).toHaveBeenCalledWith('project-one', 'job-one'))
    expect(await screen.findByText('chair · 84% model confidence')).toBeInTheDocument()
  })
})
