import type { VenueReference } from './types'

export type VenueFilter = 'all' | VenueReference['category']

export function filterVenues(
  items: VenueReference[],
  searchTerm: string,
  category: VenueFilter,
): VenueReference[] {
  const normalizedTerm = searchTerm.trim().toLocaleLowerCase()

  return items.filter((venue) => {
    const matchesCategory = category === 'all' || venue.category === category
    const searchableText = `${venue.name} ${venue.city} ${venue.state}`.toLocaleLowerCase()
    const matchesSearch = normalizedTerm.length === 0 || searchableText.includes(normalizedTerm)
    return matchesCategory && matchesSearch
  })
}
