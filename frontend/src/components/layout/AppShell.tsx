import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { ArrowUpRight, Menu, PanelsTopLeft, X } from 'lucide-react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { BackendStatus } from '../status/BackendStatus'

const navItems = [
  { to: '/#venues', label: 'Venues', section: true },
  { to: '/upload', label: 'Upload venue', section: false },
  { to: '/studio', label: 'Studio', section: false },
  { to: '/settings', label: 'Settings', section: false },
]

function NavigationLinks({
  activePath,
  activeHash,
  onNavigate,
}: {
  activePath: string
  activeHash: string
  onNavigate: () => void
}) {
  return <>
    {navItems.map(({ to, label, section }) => {
      const active = section
        ? activePath === '/' && activeHash === '#venues'
        : activePath === to
      return <Link
        aria-current={active ? (section ? 'location' : 'page') : undefined}
        className={`min-h-11 rounded-full px-3.5 py-2.5 text-[13px] font-semibold transition-colors lg:px-4 ${active ? 'bg-brand-navy text-brand-cream' : 'text-ink-muted hover:bg-brand-white hover:text-brand-navy'}`}
        key={to}
        onClick={onNavigate}
        to={to}
      >{label}</Link>
    })}
  </>
}

export function AppShell() {
  const location = useLocation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const scrollHomeOnNextNavigation = useRef(false)
  const path = location.pathname
  const hash = location.hash

  useEffect(() => {
    let timer: number | undefined
    if (hash === '#venues') {
      timer = window.setTimeout(() => {
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
        document.getElementById('venues')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
      }, 0)
    } else if (scrollHomeOnNextNavigation.current) {
      timer = window.setTimeout(() => {
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
        window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })
      }, 0)
    }
    scrollHomeOnNextNavigation.current = false
    return () => { if (timer !== undefined) window.clearTimeout(timer) }
  }, [location.key, path, hash])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [mobileMenuOpen])

  useEffect(() => {
    const closeOnHistoryNavigation = () => setMobileMenuOpen(false)
    window.addEventListener('popstate', closeOnHistoryNavigation)
    return () => window.removeEventListener('popstate', closeOnHistoryNavigation)
  }, [])

  const handleBrandClick = (event: MouseEvent<HTMLAnchorElement>) => {
    setMobileMenuOpen(false)
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (path === '/' && hash === '') {
      event.preventDefault()
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })
    } else {
      scrollHomeOnNextNavigation.current = true
    }
  }

  const closeMobileMenu = () => setMobileMenuOpen(false)

  return (
    <div className="min-h-screen w-full min-w-0 bg-brand-cream text-brand-navy">
      <header className="sticky top-0 z-40 border-b border-brand-border/80 bg-brand-cream/95 backdrop-blur-xl">
        <div className="mx-auto grid min-h-14 w-full max-w-[90rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-[var(--space-page)] py-2.5 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-x-6">
          <Link aria-label="Event Organizer home" className="flex min-w-0 items-center gap-2.5 justify-self-start sm:gap-3" onClick={handleBrandClick} to="/">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-navy text-brand-cream shadow-sm sm:size-10">
              <PanelsTopLeft size={19} strokeWidth={1.8} />
            </span>
            <span className="min-w-0"><span className="block whitespace-nowrap font-display text-sm font-extrabold tracking-tight sm:text-base">Event Organizer</span><span className="hidden text-[10px] font-medium uppercase tracking-[0.16em] text-ink-subtle sm:block">Venue Planning Studio</span></span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center justify-center gap-1 lg:flex">
            <NavigationLinks activeHash={hash} activePath={path} onNavigate={closeMobileMenu} />
          </nav>

          <div className="flex items-center justify-self-end gap-2 sm:gap-3">
            <BackendStatus compact />
            <Link className="hidden items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-coral px-4 py-2.5 text-xs font-bold text-brand-navy transition-transform hover:-translate-y-0.5 lg:inline-flex" to="/upload">New project <ArrowUpRight aria-hidden="true" size={14} /></Link>
            <button aria-controls={mobileMenuOpen ? 'mobile-primary-navigation' : undefined} aria-expanded={mobileMenuOpen} aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} className="grid size-11 place-items-center rounded-full border border-brand-border bg-brand-white text-brand-navy transition-colors hover:border-brand-coral lg:hidden" onClick={() => setMobileMenuOpen((open) => !open)} type="button">
              {mobileMenuOpen ? <X aria-hidden="true" size={19} /> : <Menu aria-hidden="true" size={19} />}
            </button>
          </div>

          {mobileMenuOpen && <nav aria-label="Main navigation" className="col-span-2 grid gap-1 border-t border-brand-border/80 pb-2 pt-3 lg:hidden" id="mobile-primary-navigation">
            <NavigationLinks activeHash={hash} activePath={path} onNavigate={closeMobileMenu} />
            <Link className="mt-2 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-brand-coral px-4 py-2.5 text-sm font-bold text-brand-navy" onClick={closeMobileMenu} to="/upload">New project <ArrowUpRight aria-hidden="true" size={15} /></Link>
          </nav>}
        </div>
      </header>
      <main className="min-w-0">
        <Outlet />
      </main>
      <footer className="border-t border-brand-border px-[var(--space-page)] py-7 text-center text-xs leading-5 text-ink-subtle">
        <p className="font-semibold text-ink-muted">Event Organizer</p>
        <p className="mt-1">Venue references are approximate and do not include verified geometry. Planning views are not certified safety or engineering assessments.</p>
      </footer>
    </div>
  )
}
