import { Search, SlidersHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import { categoryLabels, venues } from '../data'
import { filterVenues, type VenueFilter } from '../filterVenues'
import { VenueCard } from './VenueCard'

const filters: VenueFilter[] = ['all', 'stadium', 'open-air', 'garden']

export function VenueCatalogue() {
  const [search, setSearch] = useState('')
  const [activeFilter, setActiveFilter] = useState<VenueFilter>('all')
  const visibleVenues = useMemo(
    () => filterVenues(venues, search, activeFilter),
    [search, activeFilter],
  )

  return (
    <section aria-labelledby="venue-catalogue-title" className="scroll-mt-28" id="venues">
      <div className="mb-6 flex flex-col justify-between gap-5 md:flex-row md:items-end">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.17em] text-brand-coral">Explore references</p>
          <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-brand-navy" id="venue-catalogue-title">Find a place to start</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-ink-muted">
            Browse real venue references. Every listing is an approximate template; no verified model or dimensions are included.
          </p>
        </div>
        <label className="relative block w-full md:max-w-xs">
          <span className="sr-only">Search venue references</span>
          <Search aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-subtle" size={17} />
          <input
            className="w-full rounded-full border border-brand-border bg-brand-cream py-3.5 pl-11 pr-4 text-sm text-brand-navy outline-none placeholder:text-ink-subtle focus:border-brand-coral focus:ring-2 focus:ring-brand-coral/20"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name or city"
            type="search"
            value={search}
          />
        </label>
      </div>

      <div aria-label="Filter venues by category" className="mb-6 flex flex-wrap items-center gap-2" role="group">
        <SlidersHorizontal aria-hidden="true" className="mr-1 text-ink-subtle" size={16} />
        {filters.map((filter) => (
          <button
            aria-pressed={activeFilter === filter}
            className={`rounded-full border px-4 py-2 text-xs font-semibold transition-colors sm:text-sm ${activeFilter === filter ? 'border-brand-coral bg-brand-coral text-brand-navy' : 'border-brand-border bg-brand-white text-ink-muted hover:border-brand-navy/30 hover:text-brand-navy'}`}
            key={filter}
            onClick={() => setActiveFilter(filter)}
            type="button"
          >
            {categoryLabels[filter]}
          </button>
        ))}
        <span aria-live="polite" className="ml-auto text-xs font-semibold text-ink-subtle">
          {visibleVenues.length} {visibleVenues.length === 1 ? 'reference' : 'references'}
        </span>
      </div>

      {visibleVenues.length > 0 ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {visibleVenues.map((venue) => <VenueCard key={venue.id} venue={venue} />)}
        </div>
      ) : (
        <p className="rounded-card border border-dashed border-brand-border bg-brand-cream p-8 text-center text-sm text-ink-muted">
          No venue references match that search. Try another city or category.
        </p>
      )}
    </section>
  )
}
