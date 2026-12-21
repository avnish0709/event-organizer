import { afterEach, describe, expect, it, vi } from 'vitest'
import { completeProject, createProject, getConfirmedGeometry, getProject, uploadProjectFile } from './projectApi'

const project = {
  projectId: '0cc9df9c-dca2-5fac-8a98-59f66e230b1a',
  name: 'Auditorium',
  type: 'auditorium',
  dimensions: { length: 40, width: 25, unit: 'm' },
  expectedVisitors: 400,
  workflow: 'photos-only',
  createdAt: '2026-12-19T00:00:00Z',
  updatedAt: '2026-12-19T00:00:00Z',
  status: 'uploaded',
  assets: [],
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('project API client', () => {
  it('posts project metadata with an idempotency key and reads persisted state', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(project), { status: 201, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(project), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(project), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const metadata = {
      name: project.name,
      type: project.type as 'auditorium',
      dimensions: project.dimensions as { length: number; width: number; unit: 'm' },
      expectedVisitors: project.expectedVisitors,
      workflow: project.workflow as 'photos-only',
    }
    await createProject(metadata, 'create-test-key-0001')
    await completeProject(project.projectId)
    await getProject(project.projectId)

    expect(fetchMock).toHaveBeenNthCalledWith(1, expect.stringContaining('/api/v1/projects'), expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'Idempotency-Key': 'create-test-key-0001' }),
    }))
    expect(fetchMock).toHaveBeenNthCalledWith(2, expect.stringContaining(`/api/v1/projects/${project.projectId}/complete`), expect.objectContaining({ method: 'POST' }))
    expect(fetchMock).toHaveBeenNthCalledWith(3, expect.stringContaining(`/api/v1/projects/${project.projectId}`), expect.objectContaining({ headers: { Accept: 'application/json' } }))
  })

  it('reports actual XHR transfer progress and resolves only with a stored asset response', async () => {
    const progress: number[] = []
    let sentForm: FormData | undefined
    class FakeXMLHttpRequest {
      static last: FakeXMLHttpRequest
      upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null }
      status = 0
      responseText = ''
      timeout = 0
      onerror: (() => void) | null = null
      ontimeout: (() => void) | null = null
      onload: (() => void) | null = null
      headers: Record<string, string> = {}
      url = ''
      constructor() { FakeXMLHttpRequest.last = this }
      open(method: string, url: string) { expect(method).toBe('POST'); this.url = url }
      setRequestHeader(name: string, value: string) { this.headers[name] = value }
      send(body: Document | XMLHttpRequestBodyInit | null) {
        sentForm = body as FormData
        const file = sentForm.get('file') as File
        this.upload.onprogress?.({ lengthComputable: true, loaded: file.size, total: file.size } as ProgressEvent)
        this.status = 201
        this.responseText = JSON.stringify({ asset: { assetId: 'asset-1', filename: file.name } })
        this.onload?.()
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest)
    const file = new File(['image-bytes'], 'front.jpg', { type: 'image/jpeg' })

    const stored = await uploadProjectFile(project.projectId, 'photograph', file, 'file-test-key-0001', (percent) => progress.push(percent))

    expect(progress).toEqual([100])
    expect((sentForm?.get('file') as File | null)?.name).toBe(file.name)
    expect(stored.assetId).toBe('asset-1')
    expect(FakeXMLHttpRequest.last.headers['Idempotency-Key']).toBe('file-test-key-0001')
    expect(FakeXMLHttpRequest.last.headers['Content-Type']).toBeUndefined()
    expect(FakeXMLHttpRequest.last.url).toContain(`/api/v1/projects/${project.projectId}/photographs`)
  })

  it('surfaces backend validation errors instead of claiming upload success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'The file is too large.' }), { status: 413 })))
    await expect(createProject({
      name: 'Venue', type: 'auditorium', dimensions: { length: 40, width: 20, unit: 'm' }, expectedVisitors: 100, workflow: 'photos-only',
    }, 'create-test-key-0002')).rejects.toThrow('The file is too large.')
  })

  it('treats a missing confirmed blueprint as the expected photo-only state', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'No confirmed geometry.' }), { status: 404 })))
    await expect(getConfirmedGeometry(project.projectId)).resolves.toBeNull()
  })
})
