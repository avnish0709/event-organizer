import { create } from 'zustand'
import type { VenueReference, VenueType } from '../types'
import { venueTypeForCatalogueCategory } from '../venueTypeOptions'

type VenueFlowState = {
  selectedVenue: VenueReference | null
  selectedVenueType: VenueType | null
  selectVenue: (venue: VenueReference) => void
  clearSelectedVenue: () => void
}

export const useVenueFlowStore = create<VenueFlowState>((set) => ({
  selectedVenue: null,
  selectedVenueType: null,
  selectVenue: (selectedVenue) => set({
    selectedVenue,
    selectedVenueType: venueTypeForCatalogueCategory(selectedVenue.category),
  }),
  clearSelectedVenue: () => set({ selectedVenue: null, selectedVenueType: null }),
}))
