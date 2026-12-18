import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { UploadPage } from './UploadPage'

describe('UploadPage wizard', () => {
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

  it('collects dimensions and produces an explicitly local-only project draft', async () => {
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
    await user.click(screen.getByRole('button', { name: 'Prepare local draft' }))
    expect(await screen.findByText('Your local project draft is ready')).toBeInTheDocument()
    expect(screen.getByText(/Files have not been uploaded or sent to AWS/)).toBeInTheDocument()
  })

  it('shows optional indoor fields and retains entered classification details in the draft', async () => {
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
    await user.click(screen.getByRole('button', { name: 'Prepare local draft' }))
    expect(await screen.findByText(/City theatre · Theatre · 40 × 24 m/)).toBeInTheDocument()
    expect(screen.getByText(/Indoor-area measurements: ceiling 12 m · 2 floor levels · balcony available/)).toBeInTheDocument()
  })
})
