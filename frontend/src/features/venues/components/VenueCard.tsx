import { ArrowUpRight, MapPin } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { VenueReference } from '../types'
import { VenuePhotoCredit } from './VenuePhotoCredit'

const categoryText = {
  stadium: 'Cricket stadium',
  'open-air': 'Open-air venue',
  garden: 'Garden venue',
} as const

export function VenueCard({ venue }: { venue: VenueReference }) {
  return (
    <article className="group overflow-hidden rounded-card border border-brand-border bg-brand-cream shadow-card transition-transform duration-200 hover:-translate-y-1">
      <Link
        aria-label={`View ${venue.name} venue reference`}
        className="relative block aspect-[1.55] overflow-hidden bg-brand-navy/10 focus-visible:outline"
        to={`/venues/${venue.id}`}
      >
        <img
          alt={venue.photo.alt}
          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.035]"
          height="800"
          loading="lazy"
          src={venue.photo.src}
          width="1200"
        />
        <span className="absolute left-3 top-3 rounded-full border border-brand-white/70 bg-brand-white/95 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-brand-navy shadow-sm">
          {venue.templateLabel}
        </span>
        {venue.photo.representative && (
          <span className="absolute bottom-3 left-3 rounded-md bg-brand-white/95 px-2.5 py-1.5 text-[10px] font-bold text-status-amber shadow-sm">
            Representative photo · not this venue
          </span>
        )}
        <span aria-hidden="true" className="absolute bottom-3 right-3 grid size-9 place-items-center rounded-full bg-brand-coral text-brand-navy opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
          <ArrowUpRight size={17} />
        </span>
      </Link>

      <div className="space-y-3.5 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.13em] text-brand-coral">{categoryText[venue.category]}</p>
            <h3 className="mt-1 font-display text-lg font-extrabold tracking-tight text-brand-navy">{venue.name}</h3>
          </div>
          <MapPin aria-hidden="true" className="mt-1 shrink-0 text-brand-coral" size={16} />
        </div>
        <p className="text-sm text-ink-muted">{venue.city}, {venue.state}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-brand-border pt-3">
          <VenuePhotoCredit photo={venue.photo} />
          <Link className="shrink-0 text-xs font-bold text-brand-navy underline decoration-brand-coral/60 decoration-2 underline-offset-4 hover:text-brand-coral" to={`/venues/${venue.id}`}>
            Details
          </Link>
        </div>
      </div>
    </article>
  )
}
