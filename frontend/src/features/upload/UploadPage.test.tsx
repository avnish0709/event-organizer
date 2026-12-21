import { render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FileImagePreview, UploadPage } from './UploadPage'

const apiMocks = vi.hoisted(() => ({
  UploadApiError: class UploadApiError extends Error {
    constructor(message: string, readonly statusCode: number) { super(message) }
  },
  createProject: vi.fn(),
  uploadProjectFile: vi.fn(),
  completeProject: vi.fn(),
  getProject: vi.fn(),
  getConfirmedGeometry: vi.fn(),
  getLatestPhotographAnalysis: vi.fn(),
  getPhotographAnalysis: vi.fn(),
  getPhotographAnalysisPreview: vi.fn(),
  getPhotographMatchPreview: vi.fn(),
  getStoredPhotographSource: vi.fn(),
  retryPhotographAnalysis: vi.fn(),
  savePhotographAnnotations: vi.fn(),
  startPhotographAnalysis: vi.fn(),
}))

vi.mock('./projectApi', () => apiMocks)

const storedProject = {
  projectId: 'project-test-id', status: 'draft', name: 'Garden stage', type: 'open-air-event-ground',
  dimensions: { length: 30, width: 20, unit: 'm' }, expectedVisitors: 200, workflow: 'photos-only',
  createdAt: '', updatedAt: '', assets: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  apiMocks.createProject.mockResolvedValue(storedProject)
  apiMocks.uploadProjectFile.mockImplementation(async (_id, _purpose, file, _key, onProgress) => {
    onProgress(100)
    return { assetId: `asset-${file.name}`, filename: file.name, purpose: _purpose, sizeBytes: file.size }
  })
  apiMocks.completeProject.mockResolvedValue({ ...storedProject, status: 'uploaded' })
  apiMocks.getProject.mockResolvedValue({ ...storedProject, status: 'uploaded', assets: [
    { assetId: 'stored-photo-a', purpose: 'photograph', filename: 'one.jpg', contentType: 'image/jpeg', sizeBytes: 100, uploadedAt: '' },
    { assetId: 'stored-photo-b', purpose: 'photograph', filename: 'two.jpg', contentType: 'image/jpeg', sizeBytes: 100, uploadedAt: '' },
  ] })
  apiMocks.getConfirmedGeometry.mockResolvedValue(null)
  apiMocks.getLatestPhotographAnalysis.mockResolvedValue(null)
  apiMocks.getStoredPhotographSource.mockResolvedValue(new Blob(['image'], { type: 'image/jpeg' }))
})

describe('UploadPage wizard', () => {
  it('keeps the active file preview URL valid through StrictMode setup and revokes it only when the preview unmounts', async () => {
    let sequence = 0
    const create = vi.fn(() => `blob:preview-${++sequence}`)
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    const file = new File(['image'], 'hall.jpg', { type: 'image/jpeg' })
    const view = render(<StrictMode><FileImagePreview file={file} /></StrictMode>)
    expect(await screen.findByAltText('Preview of hall.jpg')).toHaveAttribute('src', 'blob:preview-2')
    expect(revoke).toHaveBeenCalledTimes(1)
    view.rerender(<StrictMode><FileImagePreview file={file} /></StrictMode>)
    expect(create).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(revoke).toHaveBeenCalledTimes(2)
  })

  it('reopens an uploaded project from its projectId URL and restores saved metadata and files', async () => {
    apiMocks.getProject.mockResolvedValue({
      projectId: 'existing-project', status: 'uploaded', name: 'Saved indoor hall', type: 'auditorium',
      dimensions: { length: 42, width: 28, height: 11, unit: 'm' }, expectedVisitors: 900, workflow: 'photos-only',
      indoorMeasurements: { ceilingHeight: 11, numberOfFloorLevels: 2 }, createdAt: '', updatedAt: '',
      assets: [{ assetId: 'stored-photo', purpose: 'photograph', filename: 'north.jpg', contentType: 'image/jpeg', sizeBytes: 500, uploadedAt: '' }],
    })
    render(<MemoryRouter initialEntries={['/upload?projectId=existing-project']}><UploadPage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Review project' })).toBeInTheDocument()
    expect(await screen.findByText(/Saved indoor hall.*42 × 28 m.*900 expected visitors/)).toBeInTheDocument()
    expect(screen.getAllByText('north.jpg').length).toBeGreaterThan(1)
    expect(apiMocks.getProject).toHaveBeenCalledWith('existing-project')
  })

  it('validates venue details before continuing to choose a workflow', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText('Enter a venue name with at least two characters.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Venue name'), 'Garden stage')
    await user.type(screen.getByLabelText('Expected visitors'), '250')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('heading', { name: 'Choose workflow' })).toBeInTheDocument()
  })

  it('requires a custom venue description before continuing', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Venue name'), 'Unique space')
    await user.type(screen.getByLabelText('Expected visitors'), '150')
    await user.selectOptions(screen.getByLabelText('Venue type'), 'custom')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText('Specify the custom venue type.')).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Specify the venue type/), 'Converted warehouse')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('heading', { name: 'Choose workflow' })).toBeInTheDocument()
  })

  it('creates a project, uploads each photo, and waits for backend confirmation', async () => {
    const user = userEvent.setup()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:preview') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Venue name'), 'Garden stage')
    await user.type(screen.getByLabelText('Expected visitors'), '250')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByLabelText(/No blueprint/))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    const photos = screen.getByLabelText('Reference photographs · at least 2')
    await user.upload(photos, [new File(['a'], 'front.jpg', { type: 'image/jpeg' }), new File(['b'], 'side.jpg', { type: 'image/jpeg' })])
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByLabelText('Length'), '80')
    await user.type(screen.getByLabelText('Width'), '45')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('heading', { name: 'Review project' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create project and upload' }))
    expect(await screen.findByText('Project and files saved to private S3')).toBeInTheDocument()
    expect(apiMocks.createProject).toHaveBeenCalledOnce()
    expect(apiMocks.uploadProjectFile).toHaveBeenCalledTimes(2)
    expect(apiMocks.completeProject).toHaveBeenCalledWith('project-test-id')
    expect(apiMocks.getProject).toHaveBeenCalledWith('project-test-id')
  })

  it('retains original photos and project details when metadata creation fails, then retries with the same idempotency key', async () => {
    const user = userEvent.setup()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:preview') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    apiMocks.createProject.mockRejectedValueOnce(new Error('AWS session credentials expired or are invalid. Reauthenticate the configured AWS profile and retry.'))
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Venue name'), 'Saved auditorium')
    await user.type(screen.getByLabelText('Expected visitors'), '700')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByLabelText(/No blueprint/))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    const selectedFiles = [new File(['front'], 'front.jpg', { type: 'image/jpeg' }), new File(['side'], 'side.jpg', { type: 'image/jpeg' })]
    await user.upload(screen.getByLabelText('Reference photographs · at least 2'), selectedFiles)
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByLabelText('Length'), '42')
    await user.type(screen.getByLabelText('Width'), '28')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'Create project and upload' }))
    expect(await screen.findByText(/AWS session credentials expired or are invalid/)).toBeInTheDocument()
    expect(screen.getAllByText(/front.jpg|side.jpg/).length).toBeGreaterThanOrEqual(2)
    expect(apiMocks.uploadProjectFile).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Retry failed uploads' }))
    expect(await screen.findByText('Project and files saved to private S3')).toBeInTheDocument()
    expect(apiMocks.createProject).toHaveBeenCalledTimes(2)
    expect(apiMocks.uploadProjectFile).toHaveBeenCalledTimes(2)
  })

  it('shows a failed file and retries only that file before reporting success', async () => {
    const user = userEvent.setup()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:preview') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    apiMocks.uploadProjectFile.mockRejectedValueOnce(new apiMocks.UploadApiError('The image is corrupted or unreadable.', 415))
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Venue name'), 'Garden stage')
    await user.type(screen.getByLabelText('Expected visitors'), '250')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByLabelText(/No blueprint/))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.upload(screen.getByLabelText('Reference photographs · at least 2'), [
      new File(['a'], 'front.jpg', { type: 'image/jpeg' }),
      new File(['b'], 'side.jpg', { type: 'image/jpeg' }),
    ])
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByLabelText('Length'), '80')
    await user.type(screen.getByLabelText('Width'), '45')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'Create project and upload' }))
    expect(await screen.findByText('Project upload needs attention.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry failed uploads' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry failed uploads' }))
    expect(await screen.findByText('Project and files saved to private S3')).toBeInTheDocument()
    expect(apiMocks.uploadProjectFile).toHaveBeenCalledTimes(3)
  })

  it('replaces a rejected photograph on the same project without resending stored photos', async () => {
    const user = userEvent.setup()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:preview') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    apiMocks.uploadProjectFile.mockRejectedValueOnce(new apiMocks.UploadApiError('The image is corrupted or unreadable.', 415))
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Venue name'), 'Garden stage')
    await user.type(screen.getByLabelText('Expected visitors'), '250')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByLabelText(/No blueprint/))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.upload(screen.getByLabelText('Reference photographs · at least 2'), [
      new File(['bad'], 'bad.jpg', { type: 'image/jpeg' }),
      new File(['good'], 'good.jpg', { type: 'image/jpeg' }),
    ])
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.type(screen.getByLabelText('Length'), '80')
    await user.type(screen.getByLabelText('Width'), '45')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'Create project and upload' }))
    expect(await screen.findByRole('button', { name: 'Retry failed uploads' })).toBeInTheDocument()
    await user.upload(screen.getByLabelText('Replace bad.jpg'), new File(['replacement'], 'replacement.webp', { type: 'image/webp' }))
    await user.click(screen.getByRole('button', { name: 'Retry failed uploads' }))
    expect(await screen.findByText('Project and files saved to private S3')).toBeInTheDocument()
    expect(apiMocks.createProject).toHaveBeenCalledOnce()
    expect(apiMocks.uploadProjectFile).toHaveBeenCalledTimes(3)
    expect(apiMocks.uploadProjectFile.mock.calls[2]?.[2]).toMatchObject({ name: 'replacement.webp' })
  })

  it('uploads optional indoor details together with project metadata', async () => {
    const user = userEvent.setup()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:preview') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    render(<MemoryRouter><UploadPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Venue name'), 'City theatre')
    await user.type(screen.getByLabelText('Expected visitors'), '400')
    await user.selectOptions(screen.getByLabelText('Venue type'), 'theatre')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByLabelText(/No blueprint/))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.upload(screen.getByLabelText('Reference photographs · at least 2'), [
      new File(['front'], 'front.jpg', { type: 'image/jpeg' }),
      new File(['side'], 'side.jpg', { type: 'image/jpeg' }),
    ])
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByLabelText('Ceiling height')).toBeInTheDocument()
    expect(screen.getByLabelText('Number of floor levels')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Length'), '40')
    await user.type(screen.getByLabelText('Width'), '24')
    await user.type(screen.getByLabelText('Ceiling height'), '12')
    await user.type(screen.getByLabelText('Number of floor levels'), '2')
    await user.selectOptions(screen.getByLabelText('Balcony availability'), 'available')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByText(/Ceiling height 12 m · 2 floor levels · Balcony available/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create project and upload' }))
    expect(await screen.findByText(/City theatre · Theatre · 40 × 24 m/)).toBeInTheDocument()
    expect(screen.getByText(/Indoor-area measurements: ceiling 12 m · 2 floor levels · balcony available/)).toBeInTheDocument()
    expect(apiMocks.createProject).toHaveBeenCalledWith(expect.objectContaining({
      type: 'theatre',
      indoorMeasurements: expect.objectContaining({ ceilingHeight: 12, numberOfFloorLevels: 2, balconyAvailability: 'available' }),
    }), expect.any(String))
  })
})
