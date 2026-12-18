import { describe, expect, it } from 'vitest'
import { hasIndoorVenueDetails, venueTypeForCatalogueCategory, venueTypeGroups } from './venueTypeOptions'

describe('venue type options', () => {
  it('groups the supported outdoor, indoor, hybrid, and custom types', () => {
    expect(venueTypeGroups.map((group) => group.label)).toEqual(['Outdoor venues', 'Indoor venues', 'Additional options'])
    expect(venueTypeGroups[0]?.options.map((option) => option.value)).toContain('racecourse')
    expect(venueTypeGroups[1]?.options.map((option) => option.value)).toEqual(expect.arrayContaining(['theatre', 'arena', 'national-indoor-arenas']))
    expect(venueTypeGroups[2]?.options.map((option) => option.value)).toEqual(['hybrid', 'custom'])
  })

  it('maps legacy catalogue categories to detailed types without changing catalogue data', () => {
    expect(venueTypeForCatalogueCategory('stadium')).toBe('cricket-stadium')
    expect(venueTypeForCatalogueCategory('open-air')).toBe('open-air-event-ground')
    expect(venueTypeForCatalogueCategory('garden')).toBe('garden-lawns')
  })

  it('only offers indoor details for indoor, hybrid, or custom classifications', () => {
    expect(hasIndoorVenueDetails('theatre')).toBe(true)
    expect(hasIndoorVenueDetails('hybrid')).toBe(true)
    expect(hasIndoorVenueDetails('custom')).toBe(true)
    expect(hasIndoorVenueDetails('festival-grounds')).toBe(false)
    expect(hasIndoorVenueDetails('open-air')).toBe(false)
  })
})
