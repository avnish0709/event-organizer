import { ArrowLeft, ArrowRight, ExternalLink, MapPin } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button } from '../../../components/ui/Button'
import { venues } from '../data'
import { VenuePhotoCredit } from '../components/VenuePhotoCredit'
import { useVenueFlowStore } from '../stores/venueFlowStore'

const categoryNames = {
  stadium: 'Cricket stadium',
  'open-air': 'Open-air venue',
  garden: 'Garden venue',
} as const

export function VenueDetailPage() {
  const { venueId } = useParams()
  const navigate = useNavigate()
  const selected = venues.find((venue) => venue.id === venueId)
  const selectVenue = useVenueFlowStore((state) => state.selectVenue)

  if (!selected) {
    return (
      <section className="mx-auto max-w-3xl px-[var(--space-page)] py-24 text-center">
        <h1 className="font-display text-3xl font-extrabold text-brand-navy">Venue reference not found</h1>
        <Link className="mt-6 inline-flex text-brand-navy underline decoration-brand-coral underline-offset-4" to="/#venues">Return to venue references</Link>
      </section>
    )
  }

  return (
    <div className="mx-auto max-w-[90rem] px-[var(--space-page)] py-10 sm:py-14">
      <Link className="inline-flex items-center gap-2 text-sm font-semibold text-ink-muted hover:text-brand-navy" to="/#venues">
        <ArrowLeft aria-hidden="true" size={16} /> Back to venue references
      </Link>
      <div className="mt-7 grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
        <figure className="overflow-hidden rounded-panel border border-brand-border bg-brand-white shadow-card">
          <img alt={selected.photo.alt} className="aspect-[1.35] w-full object-cover" src={selected.photo.src} />
          {selected.photo.representative && (
            <figcaption className="border-t border-brand-border bg-status-amber-soft px-4 py-2 text-xs font-medium text-status-amber">
              Representative photo only. This photograph does not depict {selected.name}.
            </figcaption>
          )}
          <div className="p-4"><VenuePhotoCredit photo={selected.photo} /></div>
        </figure>

        <section>
          <span className="rounded-full border border-brand-border bg-brand-white px-3 py-1.5 text-xs font-bold text-ink-muted">
            {selected.templateLabel}
          </span>
          <p className="mt-6 text-[11px] font-bold uppercase tracking-[0.17em] text-brand-coral">{categoryNames[selected.category]}</p>
          <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight text-brand-navy sm:text-5xl">{selected.name}</h1>
          <p className="mt-4 inline-flex items-center gap-2 text-sm text-ink-muted">
            <MapPin aria-hidden="true" size={16} /> {selected.city}, {selected.state}
          </p>
          <p className="mt-6 text-base leading-7 text-ink-muted">{selected.description}</p>

          <div className="mt-6 rounded-card border border-status-amber/25 bg-status-amber-soft p-4 text-sm leading-6 text-brand-navy">
            This is a venue reference, not a verified digital twin. No measured dimensions or venue geometry are supplied. Add your own plan, photographs, and measurements to prepare a project.
          </div>

          <div className="mt-7 flex flex-wrap gap-3">
            <Button
              onClick={() => {
                selectVenue(selected)
                navigate('/upload')
              }}
            >
              Use as a reference <ArrowRight aria-hidden="true" size={16} />
            </Button>
            <a
              className="inline-flex items-center gap-2 rounded-full border border-brand-border bg-brand-white px-5 py-3 text-sm font-bold text-brand-navy transition-colors hover:border-brand-coral"
              href={selected.venueSourceUrl}
              rel="noreferrer"
              target="_blank"
            >
              Venue source <ExternalLink aria-hidden="true" size={14} />
            </a>
          </div>
        </section>
      </div>
    </div>
  )
}
