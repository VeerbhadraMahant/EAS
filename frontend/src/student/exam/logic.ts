// Pure exam logic. No DOM, no Dexie, no React: runnable under plain node (see logic.check.ts).

export type Status = 'not_visited' | 'not_answered' | 'answered' | 'marked' | 'answered_marked'

export interface AnswerLike {
  value: number | string | null
  marked: boolean
  visited: boolean
}

export const STATUS_ORDER: Status[] = ['not_visited', 'not_answered', 'answered', 'marked', 'answered_marked']

export const STATUS_LABEL: Record<Status, string> = {
  not_visited: 'Not visited',
  not_answered: 'Not answered',
  answered: 'Answered',
  marked: 'Marked for review',
  answered_marked: 'Answered and marked for review',
}

/** A number is an MCQ option ordinal. A string counts only if it holds a digit ("-" or "." alone is not an answer). */
export function isAnswered(v: number | string | null | undefined): boolean {
  return typeof v === 'number' || (typeof v === 'string' && /\d/.test(v))
}

export function statusOf(a: AnswerLike | undefined): Status {
  if (!a) return 'not_visited'
  const answered = isAnswered(a.value)
  if (a.marked) return answered ? 'answered_marked' : 'marked'
  if (answered) return 'answered'
  return a.visited ? 'not_answered' : 'not_visited'
}

export function countStatuses(statuses: Status[]): Record<Status, number> {
  const out: Record<Status, number> = { not_visited: 0, not_answered: 0, answered: 0, marked: 0, answered_marked: 0 }
  for (const s of statuses) out[s]++
  return out
}

// ---------- Clock ----------

/** base.at is a performance.now() reading taken when the server value arrived. Never Date-based. */
export function remainingNow(base: { remaining: number; at: number } | null, now: number): number {
  if (!base) return 0
  return Math.max(0, base.remaining - (now - base.at) / 1000)
}

/** Offline-refresh fallback only: the last server value aged by wall time. The next sync overwrites it. */
export function agedRemaining(saved: { remaining: number; savedAt: number }, nowMs: number): number {
  return Math.max(0, saved.remaining - Math.max(0, nowMs - saved.savedAt) / 1000)
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(h) + ':' + pad(m) + ':' + pad(s % 60)
}

// ---------- Outbox ----------

export const MAX_BATCH = 200
export const FLUSH_THRESHOLD = 25
export const SYNC_INTERVAL_MS = 5000

/** Oldest-first events in one request. A request carries one client_instance_id, so the batch is the leading run from one instance. */
export function nextBatch<T extends { clientInstanceId: string }>(events: T[], max = MAX_BATCH): T[] {
  if (events.length === 0) return []
  const first = events[0].clientInstanceId
  const out: T[] = []
  for (const e of events) {
    if (e.clientInstanceId !== first || out.length >= max) break
    out.push(e)
  }
  return out
}

/** Delay before the next sync. 5s when healthy; after failures 2s doubling to a 30s cap, with +-25% jitter (rand in [0,1)). */
export function nextDelayMs(failures: number, rand: number): number {
  if (failures <= 0) return SYNC_INTERVAL_MS
  const base = Math.min(30000, 2000 * 2 ** (failures - 1))
  return Math.min(30000, Math.round(base * (0.75 + 0.5 * rand)))
}

export const shouldFlushNow = (queued: number) => queued > FLUSH_THRESHOLD

// ---------- Numeric keypad ----------

export type KeypadKey = string // '0'-'9', '.', '-', 'back', 'clear'
const MAX_LEN = 12

export function keypadApply(value: string, key: KeypadKey): string {
  if (key === 'clear') return ''
  if (key === 'back') return value.slice(0, -1)
  if (key === '-') return value.startsWith('-') ? value.slice(1) : '-' + value
  if (key === '.') {
    if (value.includes('.') || value.length >= MAX_LEN) return value
    return value === '' || value === '-' ? value + '0.' : value + '.'
  }
  if (/^\d$/.test(key)) {
    if (value.replace('-', '').length >= MAX_LEN) return value
    if (value === '0' || value === '-0') return value.slice(0, -1) + key
    return value + key
  }
  return value
}

/** Map a physical keyboard key to a keypad key, or null if it is not one. */
export function keyFromEvent(key: string): KeypadKey | null {
  if (/^\d$/.test(key) || key === '.' || key === '-') return key
  if (key === 'Backspace') return 'back'
  if (key === 'Delete') return 'clear'
  return null
}

// ---------- Copy ----------

export function lockRuleText(part: { ordinal: number; lock_on_exit: boolean }, hasNext: boolean): string {
  if (!part.lock_on_exit) return 'Not locked when you leave it'
  return hasNext ? 'Part ' + part.ordinal + ' locks when you move to Part ' + (part.ordinal + 1) : 'Submitting ends the test'
}

/** Navigation order helper: index of the question after/before the current one, or the same index at the ends. */
export function stepIndex(index: number, length: number, delta: 1 | -1): number {
  return Math.min(length - 1, Math.max(0, index + delta))
}
