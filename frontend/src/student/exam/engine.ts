import { api, type Bundle, type BundleQuestion, type PartState, type SessionState } from '../../lib/api'
import { ApiError } from '../../lib/http'
import { clientInstanceId, db, getMeta, patchMeta, queueEvent, toClientEvent, type LocalAnswer, type SessionMeta } from '../../db'
import * as L from './logic'

// The player's brain. Not React: it owns the Dexie writes, the sync loop and the per-part clock,
// and publishes immutable snapshots for useSyncExternalStore. No exam-specific branching lives here.

export type Phase = 'loading' | 'error' | 'preloading' | 'interstitial' | 'running' | 'locking' | 'finished' | 'elsewhere' | 'voided'

export interface Snap {
  phase: Phase
  error: string | null
  session: SessionState | null
  bundle: Bundle | null
  images: Record<string, string> // image url -> object URL of the copy stored in Dexie
  answers: Record<string, LocalAnswer>
  qid: string | null
  preload: { done: number; total: number }
  nextPart: PartState | null
  online: boolean
  queued: number
  submitError: string | null
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const errText = (e: unknown) => (e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Something went wrong.')

const isVoided = (e: unknown) => e instanceof ApiError && e.status === 409 && e.detail === 'session_voided'

export class Engine {
  snap: Snap = {
    phase: 'loading', error: null, session: null, bundle: null, images: {}, answers: {}, qid: null,
    preload: { done: 0, total: 0 }, nextPart: null, online: navigator.onLine, queued: 0, submitError: null,
  }
  private listeners = new Set<() => void>()
  private base: { ordinal: number; remaining: number; at: number } | null = null
  private meta: SessionMeta
  private failures = 0
  private syncTimer = 0
  private expiryTimer = 0
  private flushing: Promise<boolean> | null = null
  private finishing = false
  private dead = false
  private viewed: string | null = null
  private numEv: Record<string, number> = {} // outbox id of the latest numeric event per question, replaced while unsent
  private numChain: Promise<unknown> = Promise.resolve()
  private halted = false
  private listening = false
  private retryFn: (() => void) | null = null
  private cleanups: (() => void)[] = []

  readonly sid: string

  constructor(sid: string) {
    this.sid = sid
    this.meta = { sessionId: sid, partOrdinal: 1, questionId: null, bundles: {}, state: null, clock: null }
  }

  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
  getSnapshot = () => this.snap
  private set(p: Partial<Snap>) {
    this.snap = { ...this.snap, ...p }
    this.listeners.forEach((f) => f())
  }

  /** Seconds left on the running part, counted from the last server value with performance.now deltas. */
  remaining(): number {
    const ord = this.snap.bundle?.part_ordinal
    return this.base && this.base.ordinal === ord ? L.remainingNow(this.base, performance.now()) : 0
  }

  get questions(): BundleQuestion[] {
    return [...(this.snap.bundle?.questions ?? [])].sort((a, b) => a.ordinal - b.ordinal)
  }

  // ---------- Lifecycle ----------

  async init() {
    this.halted = false
    clearTimeout(this.syncTimer)
    clearInterval(this.expiryTimer)
    this.set({ phase: 'loading', error: null })
    const [meta, rows, queued] = await Promise.all([
      getMeta(this.sid),
      db.answers.where('sessionId').equals(this.sid).toArray(),
      db.outbox.where('sessionId').equals(this.sid).count(),
    ])
    if (this.dead) return
    if (meta) this.meta = meta
    this.set({ answers: Object.fromEntries(rows.map((a) => [a.questionId, a])), queued })
    this.listenEnvironment()

    let state: SessionState
    try {
      state = await api.sessions.state(this.sid)
    } catch (e) {
      if (this.dead) return
      if (isVoided(e)) return this.stop('voided')
      const cached = this.meta.state
      if (e instanceof ApiError && e.status === 0 && cached) {
        // Offline reload: use the last server state, aging the clock by wall time. The first sync replaces it.
        const c = this.meta.clock
        state = {
          ...cached,
          parts: cached.parts.map((p) =>
            c && p.ordinal === c.ordinal && p.state === 'active' ? { ...p, remaining_seconds: L.agedRemaining(c, Date.now()) } : p,
          ),
        }
        this.set({ online: false })
      } else {
        return this.fail(errText(e), () => void this.init())
      }
    }
    if (this.dead) return
    this.reconcile(state)
    this.expiryTimer = window.setInterval(() => {
      if (this.snap.phase === 'running' && this.remaining() <= 0) void this.finishPart(true)
    }, 500)
    this.scheduleSync()
    await this.route(state, true)
  }

  destroy() {
    this.dead = true
    clearTimeout(this.syncTimer)
    clearInterval(this.expiryTimer)
    Object.values(this.snap.images).forEach((u) => URL.revokeObjectURL(u))
    this.cleanups.forEach((f) => f())
    this.cleanups = []
  }

  /** Terminal for the sync loop: nothing more is sent, but every event stays in Dexie. */
  private stop(phase: 'voided' | 'error', message: string | null = null) {
    this.halted = true
    clearTimeout(this.syncTimer)
    clearInterval(this.expiryTimer)
    this.retryFn = () => void this.init()
    this.set({ phase, error: message })
  }

  /** Stores the image in Dexie (once) and exposes it as an object URL, so an offline refresh still shows it. */
  private async cacheImage(url: string) {
    const key = this.sid + '|' + url
    let blob = (await db.images.get(key))?.blob
    for (let i = 0; !blob; i++) {
      try {
        const r = await fetch(url)
        if (!r.ok) throw new Error('status ' + r.status)
        blob = await r.blob()
        await db.images.put({ key, blob })
      } catch {
        if (i >= 2) throw new Error('A question image did not load. Check your connection and try again.')
        await sleep(1000 * (i + 1))
      }
    }
    if (!this.dead && !this.snap.images[url]) this.set({ images: { ...this.snap.images, [url]: URL.createObjectURL(blob) } })
  }

  retry() {
    this.retryFn?.()
  }

  private fail(message: string, retry: () => void) {
    this.retryFn = retry
    this.set({ phase: 'error', error: message })
  }

  private listenEnvironment() {
    if (this.listening) return // init can run again on retry
    this.listening = true
    const on = (t: EventTarget, name: string, fn: () => void) => {
      t.addEventListener(name, fn)
      this.cleanups.push(() => t.removeEventListener(name, fn))
    }
    on(document, 'visibilitychange', () => void this.emit('visibility_changed', { hidden: document.hidden }))
    on(document, 'fullscreenchange', () => void this.emit('fullscreen_changed', { fullscreen: !!document.fullscreenElement }))
    on(window, 'blur', () => void this.emit('window_blurred'))
    on(window, 'focus', () => void this.emit('window_focused'))
    on(window, 'offline', () => this.setOnline(false))
    on(window, 'online', () => {
      this.setOnline(true)
      this.kick()
    })
  }

  private setOnline(online: boolean) {
    if (online === this.snap.online) return
    this.set({ online })
    void this.emit('connection_state_changed', { online })
  }

  // ---------- Routing between parts ----------

  /** Decides what the student sees from the server's part states. A locked or submitted part is never shown again. */
  private async route(state: SessionState, resumed = false) {
    if (this.dead) return
    const active = state.parts.find((p) => p.state === 'active')
    if (active) return this.resumePart(active.ordinal, resumed)
    const pending = state.parts.find((p) => p.state === 'pending')
    if (pending && state.state !== 'submitted' && state.state !== 'graded' && state.state !== 'reported') {
      const anyDone = state.parts.some((p) => p.state === 'submitted') // 'locked' is a later part still waiting
      if (!anyDone) return this.startPart(pending.ordinal)
      this.set({ phase: 'interstitial', nextPart: pending, bundle: null, qid: null })
      return
    }
    await this.flush()
    clearTimeout(this.syncTimer)
    this.set({ phase: 'finished', bundle: null, qid: null })
  }

  private async getBundle(ordinal: number): Promise<Bundle> {
    const cached = this.meta.bundles[ordinal]
    if (cached) return cached
    const b = await api.sessions.bundle(this.sid, ordinal)
    this.meta = { ...this.meta, bundles: { ...this.meta.bundles, [ordinal]: b } }
    await patchMeta(this.sid, { bundles: this.meta.bundles })
    return b
  }

  private async resumePart(ordinal: number, resumed: boolean) {
    this.set({ phase: 'loading', error: null })
    try {
      const bundle = await this.getBundle(ordinal)
      if (this.dead) return
      this.set({ bundle, phase: 'running', nextPart: null, submitError: null })
      if (resumed) await this.emit('resumed', { reason: 'refresh' })
      const qs = this.questions
      const saved = this.meta.questionId
      await this.view(qs.find((q) => q.question_id === saved)?.question_id ?? qs[0]?.question_id)
      // Images are normally in the HTTP cache already; warm them without blocking a clock that is running.
      void Promise.all([...new Set(bundle.questions.map((q) => q.image_url).filter((u): u is string => !!u))].map((u) => this.cacheImage(u).catch(() => {})))
    } catch (e) {
      if (!this.dead) this.fail(errText(e), () => void this.resumePart(ordinal, resumed))
    }
  }

  /** fetch bundle -> preload every image -> part_preload_complete -> POST start -> clock begins. */
  async startPart(ordinal: number) {
    this.set({ phase: 'preloading', error: null, preload: { done: 0, total: 0 } })
    try {
      const bundle = await this.getBundle(ordinal)
      if (this.dead) return
      this.set({ bundle })
      if (ordinal === this.snap.session?.parts[0]?.ordinal) await this.emit('session_started')
      const urls = [...new Set(bundle.questions.map((q) => q.image_url).filter((u): u is string => !!u))]
      let done = 0
      this.set({ preload: { done, total: urls.length } })
      const queue = [...urls]
      const worker = async () => {
        for (let u = queue.shift(); u !== undefined; u = queue.shift()) {
          await this.cacheImage(u)
          this.set({ preload: { done: ++done, total: urls.length } })
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, urls.length) }, worker))
      await this.emit('part_preload_complete')
      const state = await api.sessions.startPart(this.sid, ordinal)
      if (this.dead) return
      this.reconcile(state)
      this.set({ phase: 'running', nextPart: null, submitError: null })
      await this.emit('part_clock_started')
      await this.view(this.questions[0]?.question_id)
    } catch (e) {
      if (!this.dead) this.fail(errText(e), () => void this.startPart(ordinal))
    }
  }

  // ---------- Clock and state reconciliation ----------

  private reconcile(state: SessionState) {
    this.set({ session: state })
    const act = state.parts.find((p) => p.state === 'active' && p.remaining_seconds != null)
    if (act) {
      this.base = { ordinal: act.ordinal, remaining: act.remaining_seconds as number, at: performance.now() }
      void patchMeta(this.sid, { state, clock: { ordinal: act.ordinal, remaining: act.remaining_seconds as number, savedAt: Date.now() } })
    } else {
      void patchMeta(this.sid, { state })
    }
    const b = this.snap.bundle
    if (this.snap.phase === 'running' && b) {
      const cur = state.parts.find((p) => p.ordinal === b.part_ordinal)
      if (cur && cur.state !== 'active') {
        // The server closed this part (expiry, admin action). It is unreachable now.
        this.set({ phase: 'locking' })
        void this.leaveCurrent().then(() => this.route(state))
      }
    }
  }

  // ---------- Sync loop ----------

  private scheduleSync() {
    clearTimeout(this.syncTimer)
    if (this.dead || this.halted) return
    this.syncTimer = window.setTimeout(() => void this.kick(), L.nextDelayMs(this.failures, Math.random()))
  }

  /** Flush now, then schedule the next cycle. */
  kick() {
    clearTimeout(this.syncTimer)
    return this.flush().finally(() => {
      if (this.snap.phase !== 'finished' && this.snap.phase !== 'elsewhere') this.scheduleSync()
    })
  }

  /** Sends the whole outbox (200 per request, oldest first). An empty outbox still sends a request: sync is the heartbeat. */
  flush(): Promise<boolean> {
    this.flushing ??= this.doFlush().finally(() => (this.flushing = null))
    return this.flushing
  }

  private async doFlush(): Promise<boolean> {
    let leaseValid = true
    try {
      for (;;) {
        const pending = await db.outbox.where('sessionId').equals(this.sid).sortBy('id')
        const batch = L.nextBatch(pending)
        const instance = batch[0]?.clientInstanceId ?? clientInstanceId
        const res = await api.sessions.sync(this.sid, instance, batch.map(toClientEvent))
        const acked = batch.filter((e) => e.clientSeq <= res.acked_seq).map((e) => e.id as number)
        await db.outbox.bulkDelete(acked)
        if (instance === clientInstanceId) leaseValid = res.lease_valid
        this.failures = 0
        this.setOnline(true)
        this.set({ queued: pending.length - acked.length })
        if (this.dead) return true
        this.reconcile(res.state)
        // Leftovers from before a refresh go under their own instance id; finish with a heartbeat under ours.
        if (pending.length > batch.length || instance !== clientInstanceId) continue
        break
      }
    } catch (e) {
      if (isVoided(e)) this.stop('voided')
      else if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401)
        this.stop('error', errText(e)) // a request the server refuses will not succeed on retry
      else {
        this.failures++ // status 0 and 5xx: offline, back off and retry. 401 is handled by http.ts
        this.setOnline(false)
      }
      return false
    }
    if (!leaseValid && this.snap.phase !== 'finished') {
      // Everything is drained (the final flush), so nothing is lost by stopping here.
      clearTimeout(this.syncTimer)
      this.set({ phase: 'elsewhere' })
    }
    return true
  }

  // ---------- Events ----------

  private emit(type: string, payload: Record<string, unknown> = {}) {
    return queueEvent(this.sid, this.snap.bundle?.part_id ?? null, type, payload).then(() => {
      if (this.dead) return
      this.set({ queued: this.snap.queued + 1 })
      if (L.shouldFlushNow(this.snap.queued)) void this.kick()
    })
  }

  private async leaveCurrent() {
    await this.numChain
    const q = this.viewed
    this.viewed = null
    if (q) await this.emit('question_left', { question_id: q })
  }

  // ---------- Navigation ----------

  async view(qid: string | undefined) {
    if (!qid) return
    await this.leaveCurrent()
    this.viewed = qid
    this.set({ qid })
    void patchMeta(this.sid, { questionId: qid, partOrdinal: this.snap.bundle?.part_ordinal ?? 1 })
    await this.put(qid, { visited: true }, [['question_viewed', { question_id: qid }]])
  }

  private step(delta: 1 | -1) {
    const qs = this.questions
    const i = qs.findIndex((q) => q.question_id === this.snap.qid)
    return this.view(qs[L.stepIndex(i, qs.length, delta)]?.question_id)
  }
  next = () => this.step(1)
  back = () => this.step(-1)

  jump(qid: string) {
    void this.emit('palette_jump', { question_id: qid })
    return this.view(qid)
  }

  switchSubject(subject: string) {
    void this.emit('subject_tab_switched', { subject })
    return this.view(this.questions.find((q) => q.subject === subject)?.question_id)
  }

  // ---------- Answering ----------

  /** Updates the screen, then writes the answer row and its events to IndexedDB in one transaction. */
  private async put(qid: string, patch: Partial<LocalAnswer>, events: [string, Record<string, unknown>][] = [], replaceId?: number) {
    const base: LocalAnswer = this.snap.answers[qid] ?? { sessionId: this.sid, questionId: qid, value: null, marked: false, visited: false }
    const a: LocalAnswer = { ...base, ...patch }
    this.set({ answers: { ...this.snap.answers, [qid]: a } })
    const partId = this.snap.bundle?.part_id ?? null
    let last: number | undefined
    await db.transaction('rw', db.answers, db.outbox, async () => {
      await db.answers.put(a)
      if (replaceId !== undefined) await db.outbox.delete(replaceId) // unsent keystroke events collapse into the newest
      for (const [type, payload] of events) last = await queueEvent(this.sid, partId, type, payload)
    })
    if (this.dead) return last
    this.set({ queued: replaceId === undefined ? this.snap.queued + events.length : await db.outbox.where('sessionId').equals(this.sid).count() })
    if (L.shouldFlushNow(this.snap.queued)) void this.kick()
    return last
  }

  private locked = () => this.snap.phase !== 'running'

  select(option: number) {
    const qid = this.snap.qid
    if (!qid || this.locked()) return
    const from = this.snap.answers[qid]?.value
    if (from === option) return
    const ev: [string, Record<string, unknown>] =
      typeof from === 'number'
        ? ['option_changed', { question_id: qid, from, to: option }]
        : ['option_selected', { question_id: qid, option }]
    return this.put(qid, { value: option }, [ev])
  }

  /** The event is queued in the same Dexie transaction as the answer, so a refresh cannot lose it.
   *  Keystrokes before the previous event was sent replace it (one event per pause, not per key). */
  setNumeric(value: string) {
    const qid = this.snap.qid
    if (!qid || this.locked()) return
    const answered = L.isAnswered(value)
    const ev: [string, Record<string, unknown>] = [answered ? 'numeric_entered' : 'answer_cleared', { question_id: qid, ...(answered ? { value } : {}) }]
    return (this.numChain = this.numChain.then(async () => {
      this.numEv[qid] = (await this.put(qid, { value: value === '' ? null : value }, [ev], this.numEv[qid])) as number
    }))
  }

  clear() {
    const qid = this.snap.qid
    if (!qid || this.locked()) return
    const had = L.isAnswered(this.snap.answers[qid]?.value)
    const replace = this.numEv[qid]
    delete this.numEv[qid]
    return this.put(qid, { value: null }, had ? [['answer_cleared', { question_id: qid }]] : [], replace)
  }

  toggleMark() {
    const qid = this.snap.qid
    if (!qid || this.locked()) return
    const marked = !this.snap.answers[qid]?.marked
    return this.put(qid, { marked }, [[marked ? 'marked_for_review' : 'unmarked_for_review', { question_id: qid }]])
  }

  async markAndNext() {
    await this.toggleMark()
    await this.next()
  }

  // ---------- Submitting a part ----------

  /** Manual: resolves to an error message, or null on success. Auto (timer expiry): never gives up. */
  async finishPart(auto: boolean): Promise<string | null> {
    const b = this.snap.bundle
    if (!b || this.finishing || this.snap.phase !== 'running') return null
    this.finishing = true
    const abort = async (msg: string) => {
      this.finishing = false
      this.set({ phase: 'running', submitError: msg })
      await this.view(this.snap.qid ?? undefined)
      return msg
    }
    this.set({ phase: 'locking', submitError: null })
    await this.leaveCurrent()
    const ok = await this.flush()
    if (!ok && !auto) return abort('Cannot reach the server. Your answers are saved on this device. Try again when you are back online.')
    if (auto && ok && this.remaining() > 0 && this.snap.session?.parts.find((p) => p.ordinal === b.part_ordinal)?.state === 'active') {
      // The sync just granted more time (admin extra time): the part is not over.
      this.finishing = false
      this.set({ phase: 'running' })
      await this.view(this.snap.qid ?? undefined)
      return null
    }
    if (!auto) {
      await this.emit('part_submitted')
      await this.flush()
    }
    for (;;) {
      if (auto) {
        // Answers typed offline must reach the server before the part is sealed.
        while (!(await this.flush())) {
          if (this.dead || this.halted) return null
          await sleep(2000)
        }
      }
      try {
        this.reconcile(await api.sessions.submitPart(this.sid, b.part_ordinal))
        break
      } catch (e) {
        if (isVoided(e)) {
          this.finishing = false
          this.stop('voided')
          return null
        }
        if (!auto) return abort(errText(e))
        try {
          const st = await api.sessions.state(this.sid)
          if (st.parts.find((p) => p.ordinal === b.part_ordinal)?.state !== 'active') {
            this.reconcile(st)
            break
          }
        } catch {
          // still offline: keep trying
        }
        await sleep(2000)
        if (this.dead) return null
      }
    }
    this.finishing = false
    await this.route(this.snap.session as SessionState)
    return null
  }
}
