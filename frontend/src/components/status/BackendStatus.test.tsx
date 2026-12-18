import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackendStatus } from './BackendStatus'

describe('BackendStatus', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows connected only after the real health service receives an ok response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    render(<BackendStatus compact />)

    expect(await screen.findByRole('status', { name: 'Backend status: connected' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/api/v1/health',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    )
  })
})
