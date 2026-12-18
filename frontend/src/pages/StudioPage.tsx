import { ArrowRight, Box, Eye, Layers3, MousePointer2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../components/ui/PageHeader'

const planned = [
  { icon: Box, title: 'Editable venue geometry', copy: 'A measured scene model generated from confirmed venue inputs.' },
  { icon: Layers3, title: 'Synchronized 2D and 3D views', copy: 'Plan overhead, then explore the same scene in 3D.' },
  { icon: Eye, title: 'Seat-level perspective', copy: 'Inspect a modeled view from a selected seat position.' },
]

export function StudioPage() {
  return (
    <section className="mx-auto max-w-[90rem] px-[var(--space-page)] py-12 sm:py-16">
      <PageHeader description="This editor is not available yet. The next scene phase will use supplied dimensions to build geometry and connect the same model to both views." eyebrow="Design workspace" title="Studio is on the roadmap." />
      <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {planned.map(({ icon: Icon, title, copy }) => <article className="rounded-card border border-brand-border bg-brand-white p-5 shadow-card" key={title}><span className="grid size-10 place-items-center rounded-xl bg-brand-cream text-brand-navy"><Icon aria-hidden="true" size={19} /></span><h2 className="mt-4 font-display text-base font-extrabold text-brand-navy">{title}</h2><p className="mt-2 text-sm leading-6 text-ink-muted">{copy}</p><span className="mt-4 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-ink-subtle"><MousePointer2 aria-hidden="true" size={13} /> Upcoming</span></article>)}
      </div>
      <Link className="mt-8 inline-flex items-center gap-2 rounded-full bg-brand-navy px-5 py-3 text-sm font-bold text-brand-cream" to="/upload">Prepare project inputs <ArrowRight aria-hidden="true" size={16} /></Link>
    </section>
  )
}
