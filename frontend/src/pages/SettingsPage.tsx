import { Info, ShieldCheck } from 'lucide-react'
import { BackendStatus } from '../components/status/BackendStatus'
import { PageHeader } from '../components/ui/PageHeader'

export function SettingsPage() {
  return (
    <section className="mx-auto max-w-[90rem] px-[var(--space-page)] py-12 sm:py-16">
      <PageHeader description="Connection and privacy information for this local development setup." eyebrow="Preferences" title="Settings" />
      <div className="mt-8 grid max-w-3xl gap-4 md:grid-cols-2">
        <article className="rounded-card border border-brand-border bg-brand-white p-5 shadow-card">
          <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-brand-cream text-brand-navy"><ShieldCheck aria-hidden="true" size={20} /></span><h2 className="font-display font-extrabold">API connection</h2></div>
          <div className="mt-5"><BackendStatus /></div>
          <p className="mt-3 text-sm leading-6 text-ink-muted">The status is checked against the configured FastAPI health endpoint.</p>
        </article>
        <article className="rounded-card border border-brand-border bg-brand-white p-5 shadow-card">
          <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-brand-cream text-brand-navy"><Info aria-hidden="true" size={20} /></span><h2 className="font-display font-extrabold">Local data</h2></div>
          <p className="mt-5 text-sm leading-6 text-ink-muted">Selected venue files are held in this browser tab only. They are not sent to the backend or AWS. Never place credentials in frontend environment variables.</p>
        </article>
      </div>
    </section>
  )
}
