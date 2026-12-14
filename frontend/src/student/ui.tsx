import { useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '../lib/http'
import { AlertIcon } from '../icons'

/** One fetch with loading and error state. key re-runs it; reload() forces a re-run. */
export function useFetch<T>(fn: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    let stale = false
    setState((s) => ({ data: s.data, loading: true }))
    fn().then(
      (data) => !stale && setState({ data, loading: false }),
      (error) => !stale && setState({ error, loading: false }),
    )
    return () => {
      stale = true
    }
    // fn is a fresh closure every render; key and n are the real inputs.
  }, [key, n])
  return { ...state, reload: () => setN((v) => v + 1) }
}

export const errorMessage = (e: unknown) =>
  e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Something went wrong.'

export function ErrorState({ error, onRetry, title = 'Could not load this page' }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div className="empty" role="alert">
      <AlertIcon style={{ width: 32, height: 32 }} />
      <h3>{title}</h3>
      <p>{errorMessage(error)}</p>
      {onRetry && (
        <button className="btn btn-ink" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

export function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="stack" aria-label={title}>
      <h2 className="section-title">
        {title}
        {count !== undefined && <span className="meta mono"> {count}</span>}
      </h2>
      {children}
    </section>
  )
}

// ---------- Formatting ----------

export const fmtNum = (n: number) => String(Math.round(n * 100) / 100)
export const pct = (ratio: number) => Math.round(ratio * 100) + '%'
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
export const fmtMinutes = (seconds: number) => Math.round(seconds / 60) + ' min'
export function fmtMs(ms: number) {
  const s = Math.round(ms / 1000)
  return s >= 3600 ? Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min' : s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s' : s + ' s'
}
