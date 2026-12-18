import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { WebsiteAssistant } from './WebsiteAssistant'

describe('WebsiteAssistant', () => {
  it('expands predefined categories, shows an answer, and has no free-text field', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    render(<MemoryRouter><WebsiteAssistant /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Open website guide' }))
    const troubleshooting = screen.getByRole('button', { name: /Troubleshooting/ })
    expect(troubleshooting).toHaveAttribute('aria-expanded', 'false')
    await user.click(troubleshooting)
    expect(troubleshooting).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Why does the API show unavailable?' }))
    expect((await screen.findAllByText(/FastAPI health endpoint/)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('can return from an answer and reset the topic list', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><WebsiteAssistant /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Open website guide' }))
    await user.click(screen.getByRole('button', { name: /Upload and reconstruction/ }))
    await user.click(screen.getByRole('button', { name: 'Are my selected files uploaded?' }))
    await user.click(screen.getByRole('button', { name: 'Back to questions' }))
    expect(screen.getByRole('button', { name: /Upload and reconstruction/ })).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Reset guide' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Upload and reconstruction/ })).toHaveAttribute('aria-expanded', 'false'))
  })
})
