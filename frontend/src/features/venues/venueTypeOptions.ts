import type { VenueCategory, VenueType } from './types'

export const venueTypeGroups = [
  {
    label: 'Outdoor venues',
    options: [
      { value: 'cricket-stadium', label: 'Cricket stadium' },
      { value: 'open-air-event-ground', label: 'Open-air event ground' },
      { value: 'garden-lawns', label: 'Garden / lawns' },
      { value: 'amphitheatre', label: 'Amphitheatre' },
      { value: 'racecourse', label: 'Racecourse' },
      { value: 'sports-ground', label: 'Sports ground' },
      { value: 'festival-grounds', label: 'Festival grounds' },
    ],
  },
  {
    label: 'Indoor venues',
    options: [
      { value: 'theatre', label: 'Theatre' },
      { value: 'auditorium', label: 'Auditorium' },
      { value: 'concert-hall', label: 'Concert hall' },
      { value: 'club-nightclub', label: 'Club / nightclub' },
      { value: 'banquet-hall', label: 'Banquet hall' },
      { value: 'convention-centre', label: 'Convention centre' },
      { value: 'exhibition-hall', label: 'Exhibition hall' },
      { value: 'indoor-sports-arena', label: 'Indoor sports arena' },
      { value: 'community-hall', label: 'Community hall' },
      { value: 'conference-hall', label: 'Conference hall' },
      { value: 'arena', label: 'Arena' },
      { value: 'national-indoor-arenas', label: 'National Indoor Arenas' },
    ],
  },
  {
    label: 'Additional options',
    options: [
      { value: 'hybrid', label: 'Hybrid indoor and outdoor venue' },
      { value: 'custom', label: 'Other / custom venue' },
    ],
  },
] as const satisfies ReadonlyArray<{ label: string; options: ReadonlyArray<{ value: VenueType; label: string }> }>

const legacyTypeLabels: Record<VenueCategory, string> = {
  stadium: 'Cricket stadium',
  'open-air': 'Open-air event ground',
  garden: 'Garden / lawns',
}

const legacyTypeDefaults: Record<VenueCategory, VenueType> = {
  stadium: 'cricket-stadium',
  'open-air': 'open-air-event-ground',
  garden: 'garden-lawns',
}

export function venueTypeLabel(type: VenueType): string {
  if (type in legacyTypeLabels) return legacyTypeLabels[type as VenueCategory]
  for (const group of venueTypeGroups) {
    const option = group.options.find((item) => item.value === type)
    if (option) return option.label
  }
  return type
}

export function venueTypeForCatalogueCategory(category: VenueCategory): VenueType {
  return legacyTypeDefaults[category]
}

export function hasIndoorVenueDetails(type: VenueType): boolean {
  if (type === 'custom' || type === 'hybrid') return true
  if (type === 'stadium' || type === 'open-air' || type === 'garden') return false
  return venueTypeGroups[1].options.some((option) => option.value === type)
}
