import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BlueprintAnalysisPanel } from './BlueprintAnalysisPanel'

const api = vi.hoisted(() => ({
  startBlueprintAnalysis: vi.fn(),
  getBlueprintAnalysis: vi.fn(),
  getBlueprintAnalysisPreview: vi.fn(),
  confirmBlueprintGeometry: vi.fn(),
  listGeometryRevisions: vi.fn(),
  getGeometryRevision: vi.fn(),
  restoreGeometryRevision: vi.fn(),
}))

vi.mock('./projectApi', () => api)

const job = {
  jobId: 'a0de78f7-f95d-45a4-b6d3-045f35910a63',
  projectId: 'project-1',
  assetId: 'd1de78f7-f95d-45a4-b6d3-045f35910a63',
  status: 'awaiting_confirmation',
  pageCount: 1,
  pageNumber: 1,
  imageWidth: 100,
  imageHeight: 100,
  previewUrl: '/preview',
  processingSteps: ['Converted to grayscale'],
  error: null,
  candidates: [{
    id: 'b0de78f7-f95d-45a4-b6d3-045f35910a63',
    kind: 'wall',
    label: 'Detected line candidate',
    pixelGeometry: 'LineString',
    pixelCoordinates: [{ x: 10, y: 20 }, { x: 80, y: 20 }],
    confidence: 0.6,
    uncertaintyPixels: 4,
    verificationStatus: 'unverified',
    sourceAssetId: 'd1de78f7-f95d-45a4-b6d3-045f35910a63',
    sourcePage: 1,
  }],
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  api.startBlueprintAnalysis.mockResolvedValue(job)
  api.getBlueprintAnalysisPreview.mockResolvedValue(new Blob(['preview'], { type: 'image/png' }))
  api.confirmBlueprintGeometry.mockResolvedValue({ schemaVersion: '1.0', analysisJobId: job.jobId, revisionNumber: 1 })
  api.listGeometryRevisions.mockResolvedValue([])
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:blueprint-preview') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}),
  })
})

describe('blueprint review and confirmation', () => {
  it('shows the private source overlay, edits a candidate, calibrates scale, and saves confirmed geometry', async () => {
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    expect(await screen.findByRole('img', { name: /Original blueprint page/ })).toBeInTheDocument()
    await user.click(screen.getByLabelText('Include Detected line candidate'))
    await user.selectOptions(screen.getByLabelText('Correct type for Detected line candidate'), 'stage')
    await user.click(screen.getByRole('button', { name: 'Set point A' }))
    const canvas = screen.getByRole('img', { name: /Geometry overlay/ })
    fireEvent.click(canvas, { clientX: 0, clientY: 0 })
    await user.click(screen.getByRole('button', { name: 'Set point B' }))
    fireEvent.click(canvas, { clientX: 100, clientY: 0 })
    await user.type(screen.getByLabelText('Measured distance (metres)'), '20')
    expect(screen.getByLabelText('Measurement reliability')).toHaveValue('user_provided_unverified')
    await user.selectOptions(screen.getByLabelText('Measurement reliability'), 'synthetic_test')
    await user.type(screen.getByLabelText('Measurement source or note'), 'synthetic interaction test')
    await user.click(screen.getByRole('button', { name: 'Confirm and save' }))

    await waitFor(() => expect(api.confirmBlueprintGeometry).toHaveBeenCalledOnce())
    expect(api.confirmBlueprintGeometry).toHaveBeenCalledWith('project-1', job.jobId, expect.objectContaining({
      calibration: { mode: 'reference_points', firstPoint: { x: 0, y: 0 }, secondPoint: { x: 100, y: 0 }, distanceMeters: 20, measurementReliability: 'synthetic_test', sourceDescription: 'synthetic interaction test' },
      elements: [expect.objectContaining({ kind: 'stage', verificationStatus: 'corrected' })],
    }))
    expect(await screen.findByRole('status')).toHaveTextContent('Confirmed geometry was saved')
  })

  it('labels a loaded legacy revision as unverified when it lacks calibration provenance', async () => {
    const legacy = {
      schemaVersion: '1.0', projectId: 'project-1', units: 'm', sourceAssetId: job.assetId, sourcePage: 1,
      calibratedBy: 'reference_points', metersPerPixel: 0.1, revisionId: 'revision-legacy', revisionNumber: 1,
      coordinateConvention: 'x-right_z-down_ground_y-up', analysisJobId: job.jobId,
      calibrationReference: { mode: 'reference_points', firstPoint: { x: 0, y: 0 }, secondPoint: { x: 100, y: 0 }, distanceMeters: 10 },
      elements: [],
    }
    api.listGeometryRevisions.mockResolvedValue([{ revisionId: legacy.revisionId, revisionNumber: 1, createdAt: '', active: true }])
    api.getGeometryRevision.mockResolvedValue(legacy)
    api.getBlueprintAnalysis.mockResolvedValue(job)
    api.getBlueprintAnalysisPreview.mockResolvedValue(new Blob(['preview'], { type: 'image/png' }))
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    expect(await screen.findByText(/Legacy measurement · reliability not recorded/)).toBeInTheDocument()
    expect(screen.getAllByText(/Legacy measurement · reliability not recorded/).length).toBeGreaterThan(0)
  })

  it('keeps viewer controls outside the responsive source, stacks calibration groups, and wraps long candidate labels', async () => {
    const longLabel = 'Detailed east concourse boundary and services annex '.repeat(4).trim()
    api.startBlueprintAnalysis.mockResolvedValueOnce({ ...job, candidates: [{ ...job.candidates[0], label: longLabel }] })
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    const overlay = await screen.findByRole('img', { name: /Geometry overlay/ })
    const viewerControls = screen.getByLabelText('Blueprint viewer controls')
    expect(viewerControls.compareDocumentPosition(overlay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: `Include ${longLabel}` })).toBeInTheDocument()
    expect(screen.getByText(new RegExp(longLabel), { selector: 'button' })).not.toHaveClass('truncate')
    await user.click(screen.getByRole('button', { name: 'Set point A' }))
    expect(overlay).toHaveClass('touch-none')
    expect(screen.getByLabelText('Calibration point A X')).toHaveClass('min-h-11')
    expect(screen.getByLabelText('Calibration point B Y')).toHaveClass('min-h-11')
    expect(screen.getByRole('button', { name: 'Zoom in' })).toHaveClass('min-w-11')
  })

  it('explains and blocks an unclassified selection before making a confirmation request', async () => {
    const user = userEvent.setup()
    api.startBlueprintAnalysis.mockResolvedValueOnce({
      ...job,
      candidates: [{ ...job.candidates[0], kind: 'line_candidate' as const }],
    })
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    await screen.findByRole('img', { name: /Original blueprint page/ })
    await user.click(screen.getByLabelText('Include Detected line candidate'))
    await user.click(screen.getByRole('button', { name: 'Set point A' }))
    const canvas = screen.getByRole('img', { name: /Geometry overlay/ })
    fireEvent.click(canvas, { clientX: 0, clientY: 0 })
    await user.click(screen.getByRole('button', { name: 'Set point B' }))
    fireEvent.click(canvas, { clientX: 100, clientY: 0 })
    await user.type(screen.getByLabelText('Measured distance (metres)'), '20')
    await user.click(screen.getByRole('button', { name: 'Confirm and save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Some selected candidates are still unclassified')
    expect(api.confirmBlueprintGeometry).not.toHaveBeenCalled()
    await user.selectOptions(screen.getByLabelText('Classify selected geometry as'), 'wall')
    await user.click(screen.getByRole('button', { name: 'Confirm and save' }))
    await waitFor(() => expect(api.confirmBlueprintGeometry).toHaveBeenCalledOnce())
    expect(api.confirmBlueprintGeometry.mock.calls[0][2].elements[0]).toMatchObject({ kind: 'wall', verificationStatus: 'corrected' })
  })

  it('preserves calibration, selected edits and retry identity across refresh after persistence failure', async () => {
    const user = userEvent.setup()
    const revision = {
      schemaVersion: '1.0', projectId: 'project-1', units: 'm', sourceAssetId: job.assetId, sourcePage: 1,
      calibratedBy: 'reference_points', metersPerPixel: 0.2, revisionId: 'revision-1', revisionNumber: 1,
      coordinateConvention: 'x-right_z-down_ground_y-up', analysisJobId: job.jobId,
      calibrationReference: { mode: 'reference_points', firstPoint: { x: 0, y: 0 }, secondPoint: { x: 100, y: 0 }, distanceMeters: 20 },
      elements: [],
    }
    api.getBlueprintAnalysis.mockResolvedValue(job)
    api.confirmBlueprintGeometry
      .mockRejectedValueOnce(new Error('Confirmed geometry could not be saved.'))
      .mockResolvedValueOnce(revision)
    const firstRender = render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    await screen.findByRole('img', { name: /Original blueprint page/ })
    await user.click(screen.getByLabelText('Include Detected line candidate'))
    await user.selectOptions(screen.getByLabelText('Correct type for Detected line candidate'), 'wall')
    await user.click(screen.getByRole('button', { name: 'Set point A' }))
    const canvas = screen.getByRole('img', { name: /Geometry overlay/ })
    fireEvent.click(canvas, { clientX: 10, clientY: 20 })
    await user.click(screen.getByRole('button', { name: 'Set point B' }))
    fireEvent.click(canvas, { clientX: 80, clientY: 20 })
    await user.type(screen.getByLabelText('Measured distance (metres)'), '14')
    await user.click(screen.getByRole('button', { name: 'Confirm and save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved')
    const pending = JSON.parse(sessionStorage.getItem(`event-organizer:blueprint-review:project-1:${job.jobId}`) ?? '{}')
    expect(pending.selectedIds).toContain(job.candidates[0].id)
    expect(pending.calibration).toEqual({ firstPoint: { x: 10, y: 20 }, secondPoint: { x: 80, y: 20 } })
    expect(pending.distanceMeters).toBe('14')
    expect(pending.confirmationId).toMatch(/^[0-9a-f-]{36}$/i)
    firstRender.unmount()

    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    expect(await screen.findByLabelText('Include Detected line candidate')).toBeChecked()
    expect(screen.getByLabelText('Correct type for Detected line candidate')).toHaveValue('wall')
    expect(screen.getByLabelText('Calibration point A X')).toHaveValue(10)
    expect(screen.getByLabelText('Calibration point B X')).toHaveValue(80)
    expect(screen.getByLabelText('Measured distance (metres)')).toHaveValue(14)
    await user.click(screen.getByRole('button', { name: 'Confirm and save' }))
    await waitFor(() => expect(api.confirmBlueprintGeometry).toHaveBeenCalledTimes(2))
    expect(api.confirmBlueprintGeometry.mock.calls[0][2].confirmationId).toBe(api.confirmBlueprintGeometry.mock.calls[1][2].confirmationId)
    expect(await screen.findByRole('status')).toHaveTextContent('revision 1')
  })

  it('paginates every candidate and bulk selects only candidates visible on the current page', async () => {
    const many = { ...job, candidates: Array.from({ length: 181 }, (_, index) => ({
      ...job.candidates[0], id: `candidate-${index}`, label: `Line ${index}`, confidence: 0.5,
    })) }
    api.startBlueprintAnalysis.mockResolvedValueOnce(many)
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    await screen.findByRole('img', { name: /Geometry overlay/ })
    await user.click(screen.getByRole('button', { name: 'Select likely on this page' }))
    expect(screen.getByText(/Page 1 of 5 · 40 selected/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Include Line 40')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByLabelText('Include Line 40')).toBeInTheDocument()
    expect(screen.getByText(/Page 2 of 5/)).toBeInTheDocument()
  })

  it('restores a saved geometry revision and loads its linked original analysis', async () => {
    const geometry = {
      schemaVersion: '1.0', projectId: 'project-1', units: 'm', sourceAssetId: job.assetId, sourcePage: 1,
      calibratedBy: 'reference_points', metersPerPixel: 0.1, revisionId: 'revision-1', revisionNumber: 2,
      coordinateConvention: 'x-right_z-down_ground_y-up', analysisJobId: job.jobId,
      calibrationReference: { mode: 'reference_points', firstPoint: { x: 0, y: 0 }, secondPoint: { x: 100, y: 0 }, distanceMeters: 10 },
      elements: [{ id: job.candidates[0].id, kind: 'wall', label: 'Confirmed wall', geometry: 'LineString', coordinates: [{ x: 1, z: 2 }, { x: 8, z: 2 }], measurements: { lengthMeters: 7 }, sourceAssetId: job.assetId, sourcePage: 1, confidence: 0.5, uncertaintyMeters: 0.5, verificationStatus: 'corrected' }],
    }
    api.listGeometryRevisions.mockResolvedValue([{ revisionId: 'revision-1', revisionNumber: 2, createdAt: '', active: true }])
    api.getGeometryRevision.mockResolvedValue(geometry)
    api.getBlueprintAnalysis.mockResolvedValue(job)
    api.getBlueprintAnalysisPreview.mockResolvedValue(new Blob(['preview'], { type: 'image/png' }))
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    expect(await screen.findByText('Revision 2 · Legacy measurement · reliability not recorded')).toBeInTheDocument()
    expect(await screen.findByLabelText('Include Confirmed wall')).toBeChecked()
    expect(api.getGeometryRevision).toHaveBeenCalledWith('project-1', 'revision-1')
    expect(api.getBlueprintAnalysis).toHaveBeenCalledWith('project-1', job.jobId)
    await user.selectOptions(screen.getByLabelText('Saved geometry revision'), 'revision-1')
    expect(api.getGeometryRevision).toHaveBeenCalledTimes(2)
  })

  it('lets the user add and remove manual geometry without accepting other candidates', async () => {
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    const canvas = await screen.findByRole('img', { name: /Geometry overlay/ })
    await user.click(screen.getByRole('button', { name: 'Add line' }))
    fireEvent.click(canvas, { clientX: 10, clientY: 10 })
    fireEvent.click(canvas, { clientX: 90, clientY: 10 })
    expect(await screen.findByLabelText('Include User added line')).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Remove User added line' }))
    expect(screen.queryByLabelText('Include User added line')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm and save' })).toBeDisabled()
  })

  it('supports keyboard vertex correction and keeps reference points aligned to a resized overlay', async () => {
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    const canvas = await screen.findByRole('img', { name: /Geometry overlay/ })
    await user.click(screen.getByText(/Detected line candidate · 60% heuristic/))
    const vertex = screen.getByRole('button', { name: 'Move Detected line candidate vertex 1' })
    vertex.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByLabelText('Point 1 X')).toHaveValue(11)
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    await user.click(screen.getByRole('button', { name: 'Pan right' }))
    expect(canvas).toBeInTheDocument()
    vi.mocked(SVGElement.prototype.getBoundingClientRect).mockReturnValueOnce({
      x: 10, y: 0, left: 10, top: 0, right: 210, bottom: 100, width: 200, height: 100, toJSON: () => ({}),
    })
    await user.click(screen.getByRole('button', { name: 'Set point A' }))
    fireEvent.click(canvas, { clientX: 110, clientY: 50 })
    expect(screen.getByLabelText('Calibration point A X')).toHaveValue(50)
    expect(screen.getByLabelText('Calibration point A Y')).toHaveValue(50)
  })

  it('drags polygon vertices and keeps the closing vertex synchronized', async () => {
    const polygonJob = { ...job, candidates: [{
      ...job.candidates[0], kind: 'boundary_candidate' as const, label: 'Possible boundary', pixelGeometry: 'Polygon' as const,
      pixelCoordinates: [{ x: 10, y: 10 }, { x: 80, y: 10 }, { x: 80, y: 80 }, { x: 10, y: 80 }, { x: 10, y: 10 }],
    }] }
    api.startBlueprintAnalysis.mockResolvedValueOnce(polygonJob)
    const user = userEvent.setup()
    render(<BlueprintAnalysisPanel projectId="project-1" unit="m" blueprints={[{
      assetId: job.assetId, purpose: 'blueprint', filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 100, uploadedAt: '',
    }]} />)
    await user.click(screen.getByRole('button', { name: 'Analyze blueprint' }))
    await screen.findByRole('img', { name: /Geometry overlay/ })
    await user.click(screen.getByText(/Possible boundary · 60% heuristic/))
    const vertex = screen.getByRole('button', { name: 'Move Possible boundary vertex 1' })
    fireEvent.pointerDown(vertex, { pointerId: 1, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(screen.getByRole('img', { name: /Geometry overlay/ }), { pointerId: 1, clientX: 30, clientY: 20 })
    fireEvent.pointerUp(screen.getByRole('img', { name: /Geometry overlay/ }), { pointerId: 1 })
    expect(screen.getByLabelText('Point 1 X')).toHaveValue(30)
    expect(screen.getByLabelText('Point 5 X')).toHaveValue(30)
    expect(screen.getByLabelText('Point 1 Y')).toHaveValue(20)
    expect(screen.getByLabelText('Point 5 Y')).toHaveValue(20)
  })
})
