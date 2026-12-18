import { describe, expect, it } from 'vitest'
import { venues } from './data'
import { filterVenues } from './filterVenues'

describe('filterVenues', () => {
  it('filters by category and matches venue name or city without case sensitivity', () => {
    expect(filterVenues(venues, '', 'stadium').map((venue) => venue.name)).toEqual(['Wankhede Stadium', 'HPCA Stadium'])
    expect(filterVenues(venues, 'dharam', 'all').map((venue) => venue.name)).toEqual(['HPCA Stadium'])
  })

  it('combines search with category filters', () => {
    expect(filterVenues(venues, 'mumbai', 'open-air')).toEqual([])
  })
})
