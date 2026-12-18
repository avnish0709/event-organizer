import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkBackendHealth } from './health'

describe('checkBackendHealth', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns connected only for a successful health response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkBackendHealth()).resolves.toEqual({ status: 'ok' })
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/health',
      expect.objectContaining({
        headers: { Accept: 'application/json' },
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('rejects HTTP failures rather than showing a fake connected state', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })))

    await expect(checkBackendHealth()).rejects.toThrow('HTTP 503')
  })

  it('rejects unexpected response bodies', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'unknown' }), { status: 200 })),
    )

    await expect(checkBackendHealth()).rejects.toThrow('unexpected shape')
  })
})
