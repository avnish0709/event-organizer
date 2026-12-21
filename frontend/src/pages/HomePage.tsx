import { ArrowDown, ArrowRight, ArrowUpRight, Aperture, MapPin, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { VenueCatalogue } from '../features/venues/components/VenueCatalogue'

export function HomePage() {
  return (
    <div className="min-w-0">
      <section className="mx-auto grid min-w-0 max-w-[90rem] gap-10 px-[var(--space-page)] pb-12 pt-10 sm:pt-16 lg:min-h-[690px] lg:grid-cols-[minmax(0,.78fr)_minmax(0,1.22fr)] lg:items-center lg:gap-12 lg:pb-20 lg:pt-12">
        <div className="relative z-10 py-5 lg:py-12">
          <p className="inline-flex items-center gap-2.5 rounded-full border border-brand-border bg-brand-white/70 px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.17em] text-ink-muted shadow-sm sm:text-[11px]"><Sparkles aria-hidden="true" className="text-brand-coral" size={14} /> Design your event, with clarity</p>
          <h1 className="mt-6 max-w-2xl font-display text-[clamp(3.1rem,6.6vw,6.6rem)] font-extrabold leading-[0.94] tracking-[-0.065em] text-brand-navy">
            Make room for <span className="relative inline-block text-brand-coral">a moment.<span aria-hidden="true" className="absolute -bottom-2 left-1 h-1.5 w-[78%] -rotate-2 rounded-full bg-brand-coral/30" /></span>
          </h1>
          <p className="mt-7 max-w-lg text-base leading-7 text-ink-muted sm:text-lg sm:leading-8">
            Bring your plans, photographs and measurements together. Explore venue references and prepare the details for your event.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link className="inline-flex min-h-13 items-center justify-center gap-2 rounded-full bg-brand-navy px-6 py-3.5 text-sm font-bold text-brand-cream shadow-card transition-transform hover:-translate-y-0.5 hover:bg-brand-navy/95" to="/#venues">Explore venues <ArrowDown aria-hidden="true" size={16} /></Link>
            <Link className="inline-flex min-h-13 items-center justify-center gap-2 rounded-full border border-brand-border bg-brand-white px-6 py-3.5 text-sm font-bold text-brand-navy transition-colors hover:border-brand-coral hover:bg-brand-white" to="/upload">Upload venue <ArrowRight aria-hidden="true" size={16} /></Link>
            <Link className="inline-flex min-h-13 items-center justify-center gap-2 rounded-full border border-brand-border bg-brand-white/70 px-5 py-3.5 text-sm font-bold text-brand-navy transition-colors hover:border-brand-coral" to="/locations"><MapPin aria-hidden="true" size={15}/> Find by location</Link>
          </div>
          <div className="mt-9 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-ink-subtle"><span>Six Indian venue references</span><span className="hidden text-brand-border sm:inline" aria-hidden="true">/</span><span>Measured inputs stay yours</span></div>
        </div>

        <figure className="relative mx-auto w-full min-w-0 max-w-[900px]">
          <div aria-hidden="true" className="absolute -inset-x-5 -inset-y-4 -rotate-2 rounded-[2.5rem] bg-brand-coral/10 sm:-inset-x-8 sm:-inset-y-6" />
          <div className="relative overflow-hidden rounded-panel border border-brand-white shadow-float">
            <img alt="Original architectural visualization of a landscaped outdoor event venue at dusk, with a stage, seating, pavilions and warm lights" className="aspect-[1.25] w-full object-cover sm:aspect-[1.4] lg:aspect-[1.08]" fetchPriority="high" src="/images/event-organizer-hero.webp" />
            <figcaption className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-4 bg-gradient-to-t from-brand-navy/90 via-brand-navy/35 to-transparent px-5 pb-5 pt-20 text-brand-white sm:px-7 sm:pb-7">
              <div><p className="text-[10px] font-bold uppercase tracking-[0.17em] text-brand-white/70">A space for possibility</p><p className="mt-1 font-display text-lg font-bold sm:text-xl">Plan a place that feels like yours.</p></div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-white/35 bg-brand-navy/30 px-3 py-1.5 text-[10px] font-semibold backdrop-blur"><Aperture aria-hidden="true" size={12} /> Original concept artwork</span>
            </figcaption>
          </div>
        </figure>
      </section>

      <section className="bg-brand-white py-[var(--space-section)]">
        <div className="mx-auto max-w-[90rem] px-[var(--space-page)]">
          <div className="mb-9 flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div><p className="text-[11px] font-bold uppercase tracking-[0.17em] text-brand-coral">Explore the catalogue</p><h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-brand-navy sm:text-4xl">A place to begin.</h2><p className="mt-3 max-w-xl text-sm leading-6 text-ink-muted">Browse real venue references. Each entry is an approximate template without verified dimensions or geometry.</p></div>
            <Link className="inline-flex items-center gap-1.5 self-start text-sm font-bold text-brand-navy underline decoration-brand-coral/60 decoration-2 underline-offset-4 transition-colors hover:text-brand-coral md:self-end" to="/upload">Have your own venue? Start here <ArrowUpRight aria-hidden="true" size={15} /></Link>
          </div>
          <VenueCatalogue />
        </div>
      </section>

      <section className="mx-auto grid max-w-[90rem] gap-6 px-[var(--space-page)] py-[var(--space-section)] lg:grid-cols-[1fr_auto] lg:items-center">
        <div className="max-w-2xl"><p className="text-[11px] font-bold uppercase tracking-[0.17em] text-brand-coral">Start with what you know</p><h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">A plan, a few photographs, a feeling.</h2><p className="mt-3 text-sm leading-6 text-ink-muted">Use a blueprint and site photos, or bring multi-angle photographs and measured dimensions. Files stay on this device for now.</p></div>
        <Link className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-brand-coral px-6 py-3 text-sm font-bold text-brand-navy transition-transform hover:-translate-y-0.5" to="/upload">Prepare venue details <ArrowRight aria-hidden="true" size={16} /></Link>
      </section>
    </div>
  )
}
