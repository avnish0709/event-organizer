import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from './App'

vi.mock('../components/status/BackendStatus', () => ({ BackendStatus: () => <span>API status</span> }))
vi.mock('../pages/StudioPage', () => ({ StudioPage: () => <h1>Venue Studio</h1> }))

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(window, 'scrollTo', { configurable: true, value: vi.fn() })
})

describe('application navigation', () => {
  it('opens a venue reference and continues to its upload form', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/']}><AppRoutes /></MemoryRouter>)
    await user.click(screen.getByRole('link', { name: /view wankhede stadium venue reference/i }))
    expect(await screen.findByRole('heading', { name: 'Wankhede Stadium' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /use as a reference/i }))
    expect(await screen.findByRole('heading', { name: 'Let’s set the scene.' })).toBeInTheDocument()
    expect(screen.getByLabelText('Venue name')).toHaveValue('Wankhede Stadium')
  })

  it.each(['/upload', '/studio', '/settings'])('opens the venue section from %s and highlights only Venues', async (path) => {
    const user = userEvent.setup()
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
    render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>)
    const initialPage = path === '/upload' ? 'Let’s set the scene.' : path === '/studio' ? 'Venue Studio' : 'Settings'
    expect(await screen.findByRole('heading', { name: initialPage }, { timeout: 15_000 })).toBeInTheDocument()
    expect(document.querySelectorAll('nav[aria-label="Main navigation"] a[aria-current]')).toHaveLength(1)
    await user.click(screen.getByRole('link', { name: 'Venues' }))
    expect(await screen.findByRole('heading', { name: /Make room for a moment/ })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Venues' })).toHaveAttribute('aria-current', 'location')
    expect(screen.queryByRole('link', { name: 'Overview' })).not.toBeInTheDocument()
    expect(document.querySelectorAll('nav[aria-label="Main navigation"] a[aria-current]')).toHaveLength(1)
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }))
  }, 15_000)

  it('uses the brand link to return home and scroll to the top', async () => {
    const user = userEvent.setup()
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    render(<MemoryRouter initialEntries={['/upload']}><AppRoutes /></MemoryRouter>)
    await user.click(screen.getByRole('link', { name: 'Event Organizer home' }))
    expect(await screen.findByRole('heading', { name: /Make room for a moment/ })).toBeInTheDocument()
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
    expect(document.querySelectorAll('nav[aria-label="Main navigation"] a[aria-current]')).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('routes New Project to upload and exposes an accessible mobile menu', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/settings']}><AppRoutes /></MemoryRouter>)
    await user.click(screen.getByRole('link', { name: /New project/ }))
    expect(await screen.findByRole('heading', { name: 'Let’s set the scene.' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }))
    expect(screen.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Open navigation menu' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps active navigation correct through back and forward history', async () => {
    const user = userEvent.setup()
    const HistoryControls = () => {
      const navigate = useNavigate()
      return <><button onClick={() => navigate(-1)} type="button">Test browser back</button><button onClick={() => navigate(1)} type="button">Test browser forward</button><AppRoutes /></>
    }
    render(<MemoryRouter initialEntries={['/upload']}><HistoryControls /></MemoryRouter>)
    await user.click(screen.getByRole('link', { name: 'Venues' }))
    expect(await screen.findByRole('link', { name: 'Venues' })).toHaveAttribute('aria-current', 'location')
    await user.click(screen.getByRole('button', { name: 'Test browser back' }))
    expect(await screen.findByRole('link', { name: 'Upload venue' })).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('button', { name: 'Test browser forward' }))
    expect(await screen.findByRole('link', { name: 'Venues' })).toHaveAttribute('aria-current', 'location')
  })
})
