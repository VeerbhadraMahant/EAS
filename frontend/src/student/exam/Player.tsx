import { Component, useEffect, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { api, type PartState } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { Link } from '../../lib/router'
import { queueEvent } from '../../db'
import { Dialog } from '../../components/Dialog'
import { Skeleton } from '../../components/Skeleton'
import { AlertIcon, ChevronLeftIcon, ChevronRightIcon, CloudIcon, CloudOffIcon } from '../../icons'
import { Engine, type Snap } from './engine'
import * as L from './logic'
import { Keypad, QuestionBody } from './Question'
import { Palette } from './Palette'
import { fmtMinutes, fmtNum } from '../ui'

// Error boundary for the player (CLAUDE.md rule 7): logs client_error, then remounts from Dexie.
class PlayerBoundary extends Component<{ sessionId: string; children: ReactNode }, { error: Error | null; n: number }> {
  state = { error: null as Error | null, n: 0 }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    void queueEvent(this.props.sessionId, null, 'client_error', { message: error.message }).catch(() => {})
  }
  render() {
    if (this.state.error) {
      return (
        <div className="state-screen" role="alert">
          <AlertIcon style={{ width: 40, height: 40 }} />
          <h2>The paper hit a problem</h2>
          <p className="meta">Your answers and the clock are safe. Resuming reloads them from this device and the server.</p>
          <button className="btn" onClick={() => this.setState((s) => ({ error: null, n: s.n + 1 }))}>
            Resume paper
          </button>
        </div>
      )
    }
    return <div key={this.state.n}>{this.props.children}</div>
  }
}

export function Player({ sessionId }: { sessionId: string }) {
  return (
    <PlayerBoundary sessionId={sessionId}>
      <PlayerHost sessionId={sessionId} />
    </PlayerBoundary>
  )
}

function PlayerHost({ sessionId }: { sessionId: string }) {
  const [engine, setEngine] = useState<Engine | null>(null)
  useEffect(() => {
    const e = new Engine(sessionId)
    setEngine(e)
    void e.init()
    return () => e.destroy()
  }, [sessionId])
  return engine ? <PlayerView engine={engine} /> : <Loading />
}

function Loading() {
  return (
    <div className="player-screen" role="status" aria-busy="true" aria-label="Loading your paper">
      <Skeleton height={40} width="50%" />
      <Skeleton height={160} />
    </div>
  )
}

function PlayerView({ engine }: { engine: Engine }) {
  const s = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  switch (s.phase) {
    case 'loading':
      return <Loading />
    case 'error':
      return (
        <div className="state-screen" role="alert">
          <AlertIcon style={{ width: 40, height: 40 }} />
          <h2>Could not load your paper</h2>
          <p className="meta">{s.error}</p>
          <div className="row">
            <button className="btn" onClick={() => engine.retry()}>
              Try again
            </button>
            <Link className="btn btn-ghost" to="/tests">
              Back to tests
            </Link>
          </div>
        </div>
      )
    case 'preloading':
      return (
        <div className="player-screen" role="status">
          <h1>Loading your questions</h1>
          <p className="meta">
            Every question is saved to this device before the clock starts, so a weak connection cannot interrupt the paper.
          </p>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={s.preload.total || 1} aria-valuenow={s.preload.done} aria-label="Images loaded">
            <span style={{ '--value': s.preload.total ? s.preload.done / s.preload.total : 0.1 } as React.CSSProperties} />
          </div>
          <p className="meta mono">
            {s.preload.total ? s.preload.done + ' of ' + s.preload.total + ' images' : 'Preparing the part'}
          </p>
        </div>
      )
    case 'interstitial':
      return <Interstitial engine={engine} s={s} />
    case 'finished':
      return <Submitted sessionId={engine.sid} />
    case 'voided':
      return (
        <div className="state-screen" role="alert">
          <h2>Your attempt was reset</h2>
          <p className="meta">Your teacher reset this attempt, so it can no longer be continued. Go back to your tests to start again.</p>
          <Link className="btn" to="/tests">
            Back to tests
          </Link>
        </div>
      )
    case 'elsewhere':
      return (
        <div className="state-screen" role="alert">
          <h2>This paper is open in another window</h2>
          <p className="meta">
            Your answers up to now are saved. Only one window can run the paper at a time. Close the other window, or use this one instead.
          </p>
          <button className="btn" onClick={() => location.reload()}>
            Use this window
          </button>
        </div>
      )
    default:
      return <Running engine={engine} s={s} />
  }
}

function Interstitial({ engine, s }: { engine: Engine; s: Snap }) {
  const part = s.nextPart as PartState
  const parts = s.session?.parts ?? []
  const done = parts.filter((p) => p.state === 'submitted')
  const hasNext = parts.some((p) => p.ordinal > part.ordinal)
  return (
    <div className="player-screen">
      {done.length > 0 && <p className="eyebrow">Part {done[done.length - 1].ordinal} submitted</p>}
      <h1>
        Part {part.ordinal}: {part.title}
      </h1>
      <dl className="dl">
        <dt>Time allowed</dt>
        <dd className="mono">{fmtMinutes(part.duration_seconds)}</dd>
        <dt>Questions</dt>
        <dd className="mono">{part.question_count}</dd>
        <dt>Subjects</dt>
        <dd>{part.subjects.join(', ')}</dd>
        <dt>Lock rule</dt>
        <dd>{L.lockRuleText(part, hasNext)}</dd>
      </dl>
      <p className="meta">The clock for this part starts after the questions finish loading.</p>
      <div>
        <button className="btn" autoFocus onClick={() => void engine.startPart(part.ordinal)}>
          Start part {part.ordinal}
        </button>
      </div>
    </div>
  )
}

function Submitted({ sessionId }: { sessionId: string }) {
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let stop = false
    const poll = async () => {
      try {
        await api.sessions.report(sessionId)
        if (!stop) setReady(true)
        return
      } catch (e) {
        const detail = (e as { detail?: string }).detail
        if (!stop) setErr(detail === 'not_ready' ? null : (e as Error).message)
      }
      if (!stop) timer = window.setTimeout(poll, 3000)
    }
    let timer = window.setTimeout(poll, 0)
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [sessionId])
  return (
    <div className="player-screen" role="status">
      <p className="eyebrow">Submitted</p>
      <h1>Your test is submitted</h1>
      {ready ? (
        <>
          <p>Your report is ready.</p>
          <div className="row">
            <Link className="btn" to={'/report/' + sessionId}>
              View report
            </Link>
            <Link className="btn btn-ghost" to="/tests">
              Back to tests
            </Link>
          </div>
        </>
      ) : (
        <>
          <p>We are marking your paper and preparing your report. This page checks every few seconds.</p>
          {err && <p className="error-text">{err} Still trying.</p>}
          <Skeleton height={12} width="60%" />
          <div>
            <Link className="btn btn-ghost" to="/tests">
              Back to tests
            </Link>
          </div>
        </>
      )}
    </div>
  )
}

function Clock({ engine }: { engine: Engine }) {
  const [sec, setSec] = useState(engine.remaining())
  useEffect(() => {
    const id = setInterval(() => setSec(engine.remaining()), 250)
    return () => clearInterval(id)
  }, [engine])
  const warn = [60, 300, 600].find((t) => sec <= t)
  return (
    <>
      <span role="timer" aria-label="Time left in this part" className={'clock mono' + (sec <= 300 ? ' clock-low' : '')}>
        {L.formatClock(sec)}
      </span>
      <span className="visually-hidden" aria-live="polite">
        {warn ? warn / 60 + (warn === 60 ? ' minute' : ' minutes') + ' left in this part' : ''}
      </span>
    </>
  )
}

function Connection({ s }: { s: Snap }) {
  const text = !s.online
    ? 'Offline' + (s.queued ? ', ' + s.queued + ' saved here' : ', answers saved here')
    : s.queued
      ? 'Saving, ' + s.queued + ' queued'
      : 'Synced'
  return (
    <span className={'conn' + (s.online ? '' : ' conn-off')} role="status">
      {s.online ? <CloudIcon className="icon" /> : <CloudOffIcon className="icon" />}
      {text}
    </span>
  )
}

function Running({ engine, s }: { engine: Engine; s: Snap }) {
  const { user } = useAuth()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const bundle = s.bundle
  const qs = engine.questions
  const q = qs.find((x) => x.question_id === s.qid)
  const part = s.session?.parts.find((p) => p.ordinal === bundle?.part_ordinal)
  if (!bundle || !q || !part) return <Loading />

  const subjects = [...new Set(qs.map((x) => x.subject))]
  const idx = qs.indexOf(q)
  const a = s.answers[q.question_id]
  const marked = !!a?.marked
  const locking = s.phase === 'locking'
  const hasNext = (s.session?.parts ?? []).some((p) => p.ordinal > part.ordinal)
  const counts = L.countStatuses(qs.map((x) => L.statusOf(s.answers[x.question_id])))

  const tabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const next = subjects[(subjects.indexOf(q.subject) + d + subjects.length) % subjects.length]
    void engine.switchSubject(next)
    queueMicrotask(() => document.getElementById('tab-' + next)?.focus())
  }

  const submit = async () => {
    setBusy(true)
    const err = await engine.finishPart(false)
    setBusy(false)
    if (!err) setConfirm(false)
  }

  return (
    <>
    <div className="player" aria-hidden={locking || undefined}>
      <header className="player-head">
        <div className="player-title">
          <strong>{s.session?.test_title}</strong>
          <span className="meta">
            Candidate: {user?.name} · Part {part.ordinal}: {part.title}
          </span>
        </div>
        <div className="player-head-right">
          <Connection s={s} />
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen().catch(() => {}))}
          >
            Full screen
          </button>
          <div className="clock-box">
            <span className="meta">Time left</span>
            <Clock engine={engine} />
          </div>
        </div>
      </header>

      <div className="player-body">
        <main className="player-main">
          <div className="tabs" role="tablist" aria-label="Subjects" onKeyDown={tabKey}>
            {subjects.map((name) => (
              <button
                key={name}
                id={'tab-' + name}
                role="tab"
                className="tab"
                aria-selected={name === q.subject}
                tabIndex={name === q.subject ? 0 : -1}
                onClick={() => void engine.switchSubject(name)}
              >
                {name}
              </button>
            ))}
          </div>

          <section className="player-q" aria-label={'Question ' + q.ordinal}>
            <div className="row-between">
              <h1 className="q-no">Question {q.ordinal}</h1>
              <span className="mono q-marks" title="Marks for correct and for wrong answer">
                +{fmtNum(q.marks_correct)} / {Math.abs(q.marks_wrong) > 0 ? '-' + fmtNum(Math.abs(q.marks_wrong)) : '0'}
              </span>
            </div>
            <QuestionBody q={q} images={s.images} />
            {q.answer_type === 'numeric' ? (
              <Keypad value={typeof a?.value === 'string' ? a.value : ''} onChange={(v) => void engine.setNumeric(v)} />
            ) : (
              <fieldset className="opts">
                <legend className="visually-hidden">Choose one answer</legend>
                {q.options.map((o) => (
                  <label key={o.ordinal} className={'check opt' + (a?.value === o.ordinal ? ' opt-on' : '')}>
                    <input type="radio" name={'q-' + q.question_id} checked={a?.value === o.ordinal} onChange={() => void engine.select(o.ordinal)} />
                    <span className="opt-n mono">{String.fromCharCode(65 + o.ordinal)}</span>
                    <span>{o.text}</span>
                  </label>
                ))}
              </fieldset>
            )}
          </section>

          <div className="player-actions">
            <div className="row">
              <button className="btn btn-ink" onClick={() => void engine.markAndNext()}>
                {marked ? 'Unmark review and next' : 'Mark for review and next'}
              </button>
              <button className="btn btn-ghost" onClick={() => void engine.clear()}>
                Clear response
              </button>
            </div>
            <div className="row">
              <button className="btn btn-ghost" disabled={idx === 0} onClick={() => void engine.back()}>
                <ChevronLeftIcon className="icon" /> Back
              </button>
              <button className="btn btn-ghost" disabled={idx === qs.length - 1} onClick={() => void engine.next()}>
                Next <ChevronRightIcon className="icon" />
              </button>
              <button className="btn" onClick={() => void engine.next()}>
                Save and next
              </button>
            </div>
          </div>
        </main>

        <aside className="player-side" aria-label="Question palette">
          <Palette
            subject={q.subject}
            questions={qs.filter((x) => x.subject === q.subject)}
            answers={s.answers}
            current={q.question_id}
            onJump={(id) => void engine.jump(id)}
          />
          <button className="btn btn-ink btn-block" onClick={() => setConfirm(true)}>
            Submit part {part.ordinal}
          </button>
        </aside>
      </div>

      <Dialog
        open={confirm && !locking}
        onClose={() => !busy && setConfirm(false)}
        title={'Submit part ' + part.ordinal + '?'}
        footer={
          <>
            <button className="btn btn-ghost" disabled={busy} onClick={() => setConfirm(false)}>
              Keep working
            </button>
            <button className="btn" disabled={busy} onClick={() => void submit()}>
              {busy ? 'Submitting' : 'Submit part ' + part.ordinal}
            </button>
          </>
        }
      >
        <div className="stack">
          <dl className="dl">
            {L.STATUS_ORDER.map((k) => (
              <div key={k} style={{ display: 'contents' }}>
                <dt>{L.STATUS_LABEL[k]}</dt>
                <dd className="mono">{counts[k]}</dd>
              </div>
            ))}
          </dl>
          <p>{part.lock_on_exit ? 'You cannot return to this part after you submit it.' : 'Your answers for this part are final once submitted.'}</p>
          {!hasNext && <p>This is the last part. Submitting it ends the test.</p>}
          {s.submitError && <p className="error-text" role="alert">{s.submitError}</p>}
        </div>
      </Dialog>
    </div>

      {locking && (
        <div className="player-lock" role="alert">
          <h2>{engine.remaining() <= 0 ? 'Time is up' : 'Submitting part ' + part.ordinal}</h2>
          <p className="meta">
            Your answers are saved on this device. If you are offline this finishes as soon as the connection returns.
          </p>
        </div>
      )}
    </>
  )
}
