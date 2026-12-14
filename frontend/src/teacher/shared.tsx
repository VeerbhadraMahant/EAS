import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../lib/http'
import type { SittingState, TestSummary } from '../lib/api'
import { EmptyState } from '../components/EmptyState'
import { Skeleton, SkeletonRows } from '../components/Skeleton'

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.detail : 'Something went wrong. Try again.')

interface Loaded<T> { data: T | null; error: string | null; loading: boolean; at: number }

/** Loads on mount and when key changes. pollMs re-fetches quietly and pauses while the tab is hidden. */
export function useLoad<T>(fn: () => Promise<T>, key: string, pollMs?: number) {
  const fnRef = useRef(fn)
  const seq = useRef(0)
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: true, at: 0 })

  useEffect(() => { fnRef.current = fn })

  const load = useCallback(async (silent: boolean) => {
    const mine = ++seq.current
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }))
    try {
      const data = await fnRef.current()
      if (mine === seq.current) setState({ data, error: null, loading: false, at: Date.now() })
    } catch (e) {
      if (mine === seq.current) setState((s) => ({ data: silent ? s.data : null, error: errMsg(e), loading: false, at: s.at }))
    }
  }, [])

  useEffect(() => {
    void load(false)
    if (!pollMs) return
    const tick = () => { if (!document.hidden) void load(true) }
    const id = setInterval(tick, pollMs)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [key, pollMs, load])

  const set = useCallback((data: T) => setState({ data, error: null, loading: false, at: Date.now() }), [])
  return { ...state, reload: () => load(false), set }
}

// ---------- formatting (en-IN) ----------
const dt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const dtYear = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 })
const rtf = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto', style: 'short' })

export const fmtDateTime = (iso: string) => dt.format(new Date(iso))
export const fmtDate = (iso: string) => dtYear.format(new Date(iso))
export const fmtNum = (n: number) => num.format(n)
/** ratio 0..1 */
export const fmtRatio = (r: number) => Math.round(r * 100) + '%'
/** already 0..100 */
export const fmtPct = (n: number | null) => (n == null ? '-' : Math.round(n) + '%')
export const marksPct = (marks: number, max: number) => (max > 0 ? (marks / max) * 100 : 0)

export function fmtClock(sec: number | null) {
  if (sec == null) return '-'
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? h + ':' + m + ':' + ss : m + ':' + ss
}

export function fmtAgo(iso: string | null) {
  if (!iso) return 'never'
  const s = Math.round((new Date(iso).getTime() - Date.now()) / 1000)
  if (Math.abs(s) < 5) return 'just now'
  if (Math.abs(s) < 60) return rtf.format(s, 'second')
  if (Math.abs(s) < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (Math.abs(s) < 86400) return rtf.format(Math.round(s / 3600), 'hour')
  return rtf.format(Math.round(s / 86400), 'day')
}

export const fmtDuration = (sec: number) => Math.round(sec / 60) + ' min'
export const fmtMs = (ms: number) => fmtClock(ms / 1000)

/** datetime-local value (no zone) to ISO UTC. */
export const localToIso = (v: string) => new Date(v).toISOString()
/** ISO to a datetime-local value in the browser zone. */
export function isoToLocal(iso: string) {
  const d = new Date(iso)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

export const excerpt = (s: string, n = 80) => (s.length > n ? s.slice(0, n).trimEnd() + '...' : s)
export const optionLetter = (i: number | null) => (i == null ? '-' : String.fromCharCode(65 + i))

// ---------- shared bits ----------
export function TestStateBadge({ t }: { t: Pick<TestSummary, 'state' | 'window_open' | 'window_close'> }) {
  if (t.state === 'draft') return <span className="badge badge-draft">Draft</span>
  if (t.state === 'archived') return <span className="badge badge-unattempted">Archived</span>
  const now = Date.now()
  const open = new Date(t.window_open).getTime() <= now && now < new Date(t.window_close).getTime()
  return open ? <span className="badge badge-live">Live</span> : <span className="badge badge-published">Published</span>
}

export function SittingBadge({ state, online }: { state: SittingState; online: boolean }) {
  if (state === 'not_started' || state === 'assigned') return <span className="badge badge-draft">Not started</span>
  if (state === 'in_progress')
    return online ? <span className="badge badge-live">In progress</span> : <span className="badge badge-warning">Offline</span>
  if (state === 'voided') return <span className="badge badge-unattempted">Voided</span>
  return <span className="badge badge-submitted">Submitted</span>
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState title="Could not load this page" action={<button className="btn btn-ink" onClick={onRetry}>Try again</button>}>
      {message}
    </EmptyState>
  )
}

export function PageSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="stack-lg">
      <div className="stack"><Skeleton height={36} width="40%" /><Skeleton height={16} width="60%" /></div>
      <SkeletonRows rows={rows} />
    </div>
  )
}

/** Keeps the old data on screen when a background refresh fails. */
export function StaleNote({ error }: { error: string | null }) {
  return error ? <p className="error-text" role="alert">{error} Showing the last data received.</p> : null
}

export function Table({ children }: { children: ReactNode }) {
  return <div className="table-wrap"><table className="table">{children}</table></div>
}

export function Delta({ last, prev }: { last: number | null; prev: number | null }) {
  if (last == null || prev == null) return <span className="meta">-</span>
  const d = Math.round(last - prev)
  if (d === 0) return <span className="num">0 pts</span>
  return d < 0
    ? <span className="badge badge-incorrect">Down {-d} pts</span>
    : <span className="badge badge-correct">Up {d} pts</span>
}
