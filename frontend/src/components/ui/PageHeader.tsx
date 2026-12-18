export function PageHeader({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="max-w-2xl"><p className="text-[11px] font-bold uppercase tracking-[0.17em] text-brand-coral">{eyebrow}</p><h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-brand-navy sm:text-4xl">{title}</h1><p className="mt-3 text-sm leading-6 text-ink-muted">{description}</p></div>
}
