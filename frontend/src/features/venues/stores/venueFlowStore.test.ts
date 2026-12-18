import { beforeEach, describe, expect, it } from 'vitest'
import { venues } from '../data'
import { useVenueFlowStore } from './venueFlowStore'

describe('venue flow store', () => {
  beforeEach(() => useVenueFlowStore.getState().clearSelectedVenue())

  it('preserves the selected catalogue venue and supplies a compatible detailed type', () => {
    const stadium = venues.find((venue) => venue.category === 'stadium')!
    useVenueFlowStore.getState().selectVenue(stadium)
    expect(useVenueFlowStore.getState().selectedVenue).toEqual(stadium)
    expect(useVenueFlowStore.getState().selectedVenueType).toBe('cricket-stadium')
  })

  it('clears venue and classification together', () => {
    useVenueFlowStore.getState().selectVenue(venues[0]!)
    useVenueFlowStore.getState().clearSelectedVenue()
    expect(useVenueFlowStore.getState().selectedVenue).toBeNull()
    expect(useVenueFlowStore.getState().selectedVenueType).toBeNull()
  })
})
