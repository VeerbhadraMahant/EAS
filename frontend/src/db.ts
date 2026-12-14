import Dexie, { type Table } from 'dexie'
import type { Bundle, ClientEvent, SessionState } from './lib/api'

// Local-first store for an in-progress sitting. Everything the player does lands here before any network call.

export interface LocalAnswer {
  sessionId: string
  questionId: string
  value: number | string | null // option ordinal for MCQ, entered text for numeric
  marked: boolean
  visited: boolean
}

export interface OutboxEvent {
  id?: number
  sessionId: string
  clientInstanceId: string
  clientSeq: number
  partId: string | null
  type: string
  clientTs: string
  payload: Record<string, unknown>
}

export interface CachedImage {
  key: string // sessionId|url
  blob: Blob
}

export interface SessionMeta {
  sessionId: string
  partOrdinal: number
  questionId: string | null
  bundles: Record<number, Bundle> // keys never exist in a bundle, so caching it is safe
  state: SessionState | null // last server state, used only when the server cannot be reached on reload
  clock: { ordinal: number; remaining: number; savedAt: number } | null
}

class EasDB extends Dexie {
  answers!: Table<LocalAnswer, [string, string]>
  outbox!: Table<OutboxEvent, number>
  meta!: Table<SessionMeta, string>
  images!: Table<CachedImage, string>

  constructor() {
    super('eas')
    // v1 held a single "events" table from the old player; it is dropped (null) and nothing reads it.
    this.version(2).stores({
      events: null,
      answers: '[sessionId+questionId], sessionId',
      outbox: '++id, sessionId',
      meta: 'sessionId',
    })
    this.version(3).stores({ images: 'key' })
  }
}

export const db = new EasDB()

/** One id per page load. A refresh gets a new id and a client_seq that restarts at 1; the server keys on both. */
export const clientInstanceId = crypto.randomUUID()
let seq = 0

/** Writes one event to the outbox. The seq is taken synchronously so ordering matches call order. */
export function queueEvent(sessionId: string, partId: string | null, type: string, payload: Record<string, unknown> = {}) {
  return db.outbox.add({
    sessionId,
    clientInstanceId,
    clientSeq: ++seq,
    partId,
    type,
    clientTs: new Date().toISOString(),
    payload,
  })
}

export const toClientEvent = (e: OutboxEvent): ClientEvent => ({
  client_seq: e.clientSeq,
  part_id: e.partId,
  type: e.type,
  client_ts: e.clientTs,
  payload: e.payload,
})

export const getMeta = (sessionId: string) => db.meta.get(sessionId)

export function patchMeta(sessionId: string, patch: Partial<SessionMeta>) {
  return db.transaction('rw', db.meta, async () => {
    const m = await db.meta.get(sessionId)
    await db.meta.put({ sessionId, partOrdinal: 1, questionId: null, bundles: {}, state: null, clock: null, ...m, ...patch })
  })
}
