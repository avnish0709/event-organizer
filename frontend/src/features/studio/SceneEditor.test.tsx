import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SceneEditor } from './SceneEditor'
import { sceneFixture } from './sceneFixtures'
import { useStudioStore } from './studioStore'
import type { VenueScene } from './types'

vi.mock('./SceneViews', () => ({
  TopDownPlan: ({ onSelect }: { onSelect: (id: string) => void }) => <button onClick={() => onSelect('stage-one')} type="button">Select stage in 2D</button>,
  VenueCanvas: ({ onSelect }: { onSelect: (id: string) => void }) => <button onClick={() => onSelect('stage-one')} type="button">Select stage in 3D</button>,
}))

describe('SceneEditor interactions', () => {
  beforeEach(() => useStudioStore.getState().setScene(sceneFixture()))

  it('uses the same selection from 2D and 3D, edits a transform and persists one shared model', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    render(<SceneEditor onSave={save} />)
    await user.click(screen.getByRole('button', { name: 'Select stage in 2D' }))
    expect(screen.getByLabelText('Position X')).toHaveValue(0)
    await user.click(screen.getByRole('button', { name: 'Select stage in 3D' }))
    await user.clear(screen.getByLabelText('Position X'))
    await user.type(screen.getByLabelText('Position X'), '3')
    await user.click(screen.getByRole('button', { name: /Save scene revision/ }))
    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    const saved = save.mock.calls[0][0] as VenueScene
    expect(saved.objects.find((item) => item.objectId === 'stage-one')?.position.x).toBe(3)
    expect(saved.objects.find((item) => item.objectId === 'stage-one')?.provenance).toBe('manual')
  })

  it('locks object editing and exposes view controls with accessible pressed state', async () => {
    const user = userEvent.setup()
    render(<SceneEditor onSave={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: '3D orbit' }))
    expect(screen.getByRole('button', { name: '3D orbit' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '2D plan' }))
    await user.click(screen.getByRole('button', { name: 'Select stage in 2D' }))
    await user.click(screen.getByRole('button', { name: 'Stage unlocked' }))
    expect(screen.getByLabelText('Position X')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Add stage' })).toBeDisabled()
  })

  it('shows indoor cutaway visibility controls and stores material edits in the shared scene', async () => {
    const base = sceneFixture()
    const wall = { ...base.objects[0], objectId: 'wall-test', kind: 'wall' as const, label: 'Wall', visible: false }
    const roof = { ...base.objects[0], objectId: 'roof-test', kind: 'roof' as const, label: 'Ceiling', visible: false }
    useStudioStore.getState().setScene({ ...base, venueType: 'auditorium', objects: [...base.objects, wall, roof] })
    const user = userEvent.setup()
    render(<SceneEditor onSave={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Show ceiling' }))
    await user.click(screen.getByRole('button', { name: 'Show walls' }))
    expect(useStudioStore.getState().scene?.objects.find((item) => item.objectId === 'roof-test')?.visible).toBe(true)
    expect(useStudioStore.getState().scene?.objects.find((item) => item.objectId === 'wall-test')?.visible).toBe(true)
    expect(screen.getByRole('button', { name: 'Interior perspective' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Hide ceiling' }))
    expect(useStudioStore.getState().scene?.objects.find((item) => item.objectId === 'roof-test')?.visible).toBe(false)
  })

  it('updates an object material colour in the authoritative scene store', async () => {
    const user = userEvent.setup()
    render(<SceneEditor onSave={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Select stage in 2D' }))
    fireEvent.change(screen.getByLabelText('Object material colour'), { target: { value: '#123456' } })
    expect(useStudioStore.getState().scene?.objects.find((item) => item.objectId === 'stage-one')?.material.color).toBe('#123456')
    expect(useStudioStore.getState().dirty).toBe(true)
  })

  it('keeps an opened historical revision read-only', async () => {
    const save = vi.fn()
    const user = userEvent.setup()
    render(<SceneEditor onSave={save} readOnly />)
    expect(screen.getByRole('status')).toHaveTextContent('immutable historical revision')
    await user.click(screen.getByRole('button', { name: 'Select stage in 2D' }))
    expect(screen.getByLabelText('Position X')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Add stage' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save scene revision/ })).not.toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
  })
})
