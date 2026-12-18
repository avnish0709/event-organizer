import { useEffect, useState } from 'react'
import { checkBackendHealth } from '../../services/api/health'

type ConnectionState = 'checking' | 'connected' | 'unavailable'

export function BackendStatus({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<ConnectionState>('checking')
  const [detail, setDetail] = useState('Checking backend')

  useEffect(() => {
    let active = true

    checkBackendHealth()
      .then((health) => {
        if (!active) return
        setState('connected')
        setDetail(`API ${health.status}`)
      })
      .catch((error: unknown) => {
        if (!active) return
        setState('unavailable')
        setDetail(error instanceof Error ? 'API unavailable' : 'API check failed')
      })

    return () => {
      active = false
    }
  }, [])

  const colors = {
    checking: 'bg-status-amber',
    connected: 'bg-status-green',
    unavailable: 'bg-status-red',
  }
  const textColors = {
    checking: 'text-status-amber',
    connected: 'text-status-green',
    unavailable: 'text-status-red',
  }

  return (
    <div
      aria-label={`Backend status: ${state}`}
      className={`flex min-h-9 items-center gap-2 rounded-full border border-brand-border bg-brand-white px-2.5 py-1.5 text-[11px] font-semibold sm:px-3 sm:text-xs ${textColors[state]}`}
      role="status"
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${colors[state]}`} />
      <span className={compact ? 'sr-only lg:not-sr-only' : undefined}>{detail}</span>
    </div>
  )
}
