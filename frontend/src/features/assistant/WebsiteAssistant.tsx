import { useEffect, useRef, useState } from 'react'
import { Aperture, ArrowLeft, ArrowRight, Box, ChevronDown, CircleHelp, Compass, Images, MessageCircle, RotateCcw, SlidersHorizontal, UsersRound, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { assistantCategories, type AssistantQuestion } from './questions'

const categoryIcons = {
  start: Compass,
  venues: Images,
  upload: Aperture,
  visualization: Box,
  production: SlidersHorizontal,
  simulation: UsersRound,
  troubleshoot: CircleHelp,
} as const

export function WebsiteAssistant() {
  const [open, setOpen] = useState(false)
  const [expandedCategory, setExpandedCategory] = useState<string | null>('start')
  const [selectedQuestion, setSelectedQuestion] = useState<AssistantQuestion | null>(null)
  const [answerProgress, setAnswerProgress] = useState<{ questionId: string; text: string }>({ questionId: '', text: '' })
  const launcherRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        launcherRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  useEffect(() => {
    if (!selectedQuestion) return
    const words = selectedQuestion.answer.split(/\s+/)
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    if (reduceMotion) {
      const timer = window.setTimeout(() => setAnswerProgress({ questionId: selectedQuestion.id, text: selectedQuestion.answer }), 0)
      return () => window.clearTimeout(timer)
    }
    let cursor = 0
    let timer: number | undefined
    let cancelled = false
    const revealNextWord = () => {
      if (cancelled) return
      cursor += 1
      setAnswerProgress({ questionId: selectedQuestion.id, text: words.slice(0, cursor).join(' ') })
      if (cursor < words.length) timer = window.setTimeout(revealNextWord, 24)
    }
    timer = window.setTimeout(revealNextWord, 70)
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [selectedQuestion])

  const reset = () => {
    setSelectedQuestion(null)
    setAnswerProgress({ questionId: '', text: '' })
    setExpandedCategory(null)
  }

  const openQuestion = (question: AssistantQuestion) => setSelectedQuestion(question)

  return (
    <>
      {open && <section aria-label="Event Organizer guide" aria-labelledby="website-guide-title" className="fixed inset-x-2 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-50 flex h-[calc(100dvh-1rem-env(safe-area-inset-bottom))] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-panel border border-brand-border bg-brand-cream shadow-float sm:inset-auto sm:bottom-24 sm:right-6 sm:h-[min(680px,calc(100dvh-7rem))] sm:w-[min(480px,calc(100vw-3rem))]" id="website-guide-panel" ref={panelRef}>
        <header className="shrink-0 bg-brand-navy px-5 py-4 text-brand-cream sm:px-6 sm:py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-white/10 text-brand-coral"><CircleHelp aria-hidden="true" size={20} /></span><div className="min-w-0"><p className="break-words font-display text-base font-extrabold" id="website-guide-title">Event Organizer guide</p><p className="mt-0.5 text-xs text-brand-cream/65">Answers about this website</p></div></div>
            <div className="flex shrink-0 items-center gap-1"><button aria-label="Reset guide" className="grid size-11 place-items-center rounded-full text-brand-cream/70 transition-colors hover:bg-brand-white/10 hover:text-brand-cream" onClick={reset} title="Reset guide" type="button"><RotateCcw aria-hidden="true" size={17} /></button><button aria-label="Close website guide" className="grid size-11 place-items-center rounded-full text-brand-cream/70 transition-colors hover:bg-brand-white/10 hover:text-brand-cream" onClick={() => { setOpen(false); launcherRef.current?.focus() }} title="Close guide" type="button"><X aria-hidden="true" size={19} /></button></div>
          </div>
          <div className="mt-4 flex items-center gap-2 border-t border-brand-white/15 pt-3 text-[10px] font-semibold uppercase tracking-[0.11em] text-brand-cream/65"><span className="size-1.5 rounded-full bg-brand-coral" /> Predefined help · no open chat</div>
        </header>

        {selectedQuestion ? <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-5">
          <button className="mb-4 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-full px-3 py-2 text-sm font-bold text-ink-muted transition-colors hover:bg-brand-white hover:text-brand-navy" onClick={() => { setSelectedQuestion(null); setAnswerProgress({ questionId: '', text: '' }) }} type="button"><ArrowLeft aria-hidden="true" size={14} /> Back to questions</button>
          <article className="min-w-0 rounded-panel border border-brand-border bg-brand-white p-4 shadow-card sm:p-6">
            <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] ${selectedQuestion.state === 'available' ? 'bg-status-green-soft text-status-green' : 'bg-status-amber-soft text-status-amber'}`}>{selectedQuestion.state === 'available' ? 'Available now' : 'Upcoming'}</span>
            <h2 className="mt-3 break-words font-display text-lg font-extrabold leading-6 text-brand-navy">{selectedQuestion.question}</h2>
            <div className="mt-4 min-h-48 min-w-0 break-words text-sm leading-7 text-ink-muted" aria-hidden="true"><p>{answerProgress.questionId === selectedQuestion.id ? answerProgress.text : ''}{(answerProgress.questionId !== selectedQuestion.id || answerProgress.text.length < selectedQuestion.answer.length) && <span className="ml-0.5 inline-block h-4 w-px animate-pulse bg-brand-coral align-middle" />}</p></div>
            <p className="sr-only" aria-live="polite">{selectedQuestion.answer}</p>
            {selectedQuestion.link && <Link className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand-navy px-4 py-2.5 text-xs font-bold text-brand-cream transition-transform hover:-translate-y-0.5" onClick={() => { setOpen(false); launcherRef.current?.focus() }} to={selectedQuestion.link.to}>{selectedQuestion.link.label}<ArrowRight aria-hidden="true" size={14} /></Link>}
          </article>
          <p className="mt-4 px-1 text-[11px] leading-5 text-ink-subtle">This guide only answers predefined questions about Event Organizer features.</p>
        </div> : <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mb-4"><p className="font-display text-lg font-extrabold text-brand-navy">What would you like to know?</p><p className="mt-1 text-xs leading-5 text-ink-muted">Choose a topic to browse common questions.</p></div>
          <div className="space-y-2">
            {assistantCategories.map((category) => {
              const Icon = categoryIcons[category.id as keyof typeof categoryIcons]
              const expanded = expandedCategory === category.id
              return <section className={`overflow-hidden rounded-card border transition-colors ${expanded ? 'border-brand-navy/20 bg-brand-white shadow-sm' : 'border-brand-border bg-brand-white/70'}`} key={category.id}>
                <h2><button aria-controls={`guide-${category.id}-questions`} aria-expanded={expanded} className="flex w-full items-center gap-3 px-3.5 py-3 text-left" onClick={() => setExpandedCategory(expanded ? null : category.id)} type="button"><span className={`grid size-9 shrink-0 place-items-center rounded-xl ${expanded ? 'bg-brand-navy text-brand-cream' : 'bg-brand-cream text-ink-muted'}`}><Icon aria-hidden="true" size={17} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-bold text-brand-navy">{category.title}</span><span className="mt-0.5 block text-[11px] leading-4 text-ink-subtle">{category.description}</span></span><ChevronDown aria-hidden="true" className={`shrink-0 text-ink-subtle transition-transform ${expanded ? 'rotate-180' : ''}`} size={17} /></button></h2>
                {expanded && <div className="space-y-1 border-t border-brand-border/70 px-3 pb-2 pt-2" id={`guide-${category.id}-questions`}>{category.questions.map((question) => <button className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold leading-5 text-ink-muted transition-colors hover:bg-brand-cream hover:text-brand-navy focus-visible:outline" key={question.id} onClick={() => openQuestion(question)} type="button"><span className="min-w-0 break-words">{question.question}</span><ArrowRight aria-hidden="true" className="shrink-0 text-brand-coral" size={14} /></button>)}</div>}
              </section>
            })}
          </div>
          <p className="mt-4 text-center text-[10px] font-medium text-ink-subtle">No free-text chat · answers reflect the current build</p>
        </div>}
      </section>}

      <button aria-controls="website-guide-panel" aria-expanded={open} aria-label={open ? 'Close website guide' : 'Open website guide'} className={`fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-[51] grid size-14 place-items-center rounded-full bg-brand-coral text-brand-navy shadow-float transition-transform hover:scale-105 focus-visible:outline sm:bottom-7 sm:right-7 sm:size-16 ${open ? 'max-sm:hidden' : ''}`} onClick={() => setOpen((value) => !value)} ref={launcherRef} type="button">
        {open ? <X aria-hidden="true" size={21} /> : <MessageCircle aria-hidden="true" size={22} strokeWidth={2.4} />}
      </button>
    </>
  )
}
