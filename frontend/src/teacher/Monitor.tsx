import { useEffect, useState } from 'react'
import { api, type Sitting } from '../lib/api'
import { Link } from '../lib/router'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { SkeletonRows } from '../components/Skeleton'
import { Stat } from '../components/Stat'
import { useToast } from '../components/Toast'
import { ErrorBlock, SittingBadge, StaleNote, Table, TestStateBadge, errMsg, fmtAgo, fmtClock, useLoad } from './shared'

function ExtraTime({ sitting, parts, onClose }: { sitting: Sitting; parts: { ordinal: number; title: string }[]; onClose: () => void }) {
  const toast = useToast()
  const [part, setPart] = useState(sitting.current_part_ordinal ?? parts[0]?.ordinal ?? 1)
  const [mins, setMins] = useState('10')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const n = Number(mins)
  const valid = Number.isInteger(n) && n >= 1 && n <= 180

  async function go() {
    setBusy(true)
    setError(null)
    try {
      await api.teacher.grantExtraTime(sitting.session_id!, part, n * 60)
      toast('Granted ' + n + ' extra minutes to ' + sitting.name)
      onClose()
    } catch (e) {
      setError(errMsg(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open onClose={onClose} title={'Grant extra time to ' + sitting.name}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={go} disabled={busy || !valid}>{busy ? 'Granting...' : 'Grant time'}</button></>}
    >
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) void go() }}>
        <div className="field">
          <label className="label" htmlFor="et-part">Part</label>
          <select id="et-part" className="select" value={part} onChange={(e) => setPart(Number(e.target.value))}>
            {parts.length === 0 && <option value={part}>Part {part}</option>}
            {parts.map((p) => <option key={p.ordinal} value={p.ordinal}>Part {p.ordinal}: {p.title}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="et-min">Minutes to add</label>
          <input id="et-min" className="input mono" type="number" min={1} max={180} value={mins} onChange={(e) => setMins(e.target.value)} aria-invalid={valid ? undefined : true} autoFocus />
          {!valid && <p className="error-text">Enter a whole number from 1 to 180.</p>}
          <p className="hint">The grant is recorded in the event log with your admin id.</p>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Dialog>
  )
}

function Reset({ sitting, onClose, onDone }: { sitting: Sitting; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function go() {
    setBusy(true)
    setError(null)
    try {
      await api.teacher.resetSession(sitting.session_id!)
      toast('Session reset for ' + sitting.name)
      onDone()
      onClose()
    } catch (e) {
      setError(errMsg(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open onClose={onClose} title={'Reset session for ' + sitting.name + '?'}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Keep session</button><button className="btn btn-danger" onClick={go} disabled={busy}>{busy ? 'Resetting...' : 'Reset session'}</button></>}
    >
      <div className="stack">
        <p>The current attempt is voided and kept in the event log. The student starts fresh, with every part and clock reset.</p>
        <p className="meta">Answers already given are not carried over. This cannot be undone.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}

export function Monitor({ id }: { id: string }) {
  const { data, error, loading, reload, at } = useLoad(() => api.teacher.monitor(id), 'monitor:' + id, 10000)
  const detail = useLoad(() => api.teacher.test(id), 'mt:' + id)
  const [now, setNow] = useState(() => Date.now())
  const [grant, setGrant] = useState<Sitting | null>(null)
  const [reset, setReset] = useState<Sitting | null>(null)

  const live = !!data?.sittings.some((s) => s.state === 'in_progress')
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live])

  const s = data?.sittings ?? []
  const count = (f: (x: Sitting) => boolean) => s.filter(f).length
  const left = (x: Sitting) => (x.remaining_seconds == null ? null : Math.max(0, x.remaining_seconds - (x.state === 'in_progress' ? (now - at) / 1000 : 0)))

  return (
    <>
      <PageHeader
        title={data ? 'Monitor: ' + data.test.title : 'Monitor'}
        subtitle={data ? <span className="row"><TestStateBadge t={data.test} /><span>Refreshes every 10 seconds while this tab is open.</span></span> : undefined}
        actions={<><Link to={'/tests/' + id} className="btn btn-ink">Test</Link><Link to={'/tests/' + id + '/results'} className="btn btn-ink">Results</Link></>}
      />
      {error && !data && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !data && !error && <SkeletonRows rows={6} height={44} />}
      {data && (
        <div className="stack-lg">
          <div className="grid-stats">
            <Stat label="Not started" value={count((x) => x.state === 'not_started' || x.state === 'assigned')} />
            <Stat label="In progress" value={count((x) => x.state === 'in_progress')} />
            <Stat label="Submitted" value={count((x) => ['submitted', 'graded', 'reported'].includes(x.state))} />
            <Stat label="Offline" value={count((x) => x.state === 'in_progress' && !x.online)} hint="Silent for 30 seconds or more" />
          </div>
          <StaleNote error={error} />
          {s.length === 0 ? (
            <EmptyState title="No students assigned">Assign this test to a batch to see its students here.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr><th>Student</th><th>Status</th><th className="num">Part</th><th className="num">Remaining</th><th>Last seen</th><th className="num">Flags</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {s.map((x) => (
                  <tr key={x.student_id}>
                    <td>
                      {x.session_id ? <Link to={'/sessions/' + x.session_id + '/report'}>{x.name}</Link> : x.name}
                      <div className="meta"><span className="mono">{x.roll_number}</span> &middot; {x.batch_name}</div>
                    </td>
                    <td>
                      <span className={'t-dot' + (x.online ? ' t-dot-on' : '')} role="img" aria-label={x.online ? 'Online' : 'Not online'} />
                      <SittingBadge state={x.state} online={x.online} />
                    </td>
                    <td className="num">{x.current_part_ordinal ?? '-'}</td>
                    <td className="num">{x.state === 'in_progress' ? fmtClock(left(x)) : '-'}</td>
                    <td>{fmtAgo(x.last_seen_at)}</td>
                    <td className="num">{x.flag_count}</td>
                    <td>
                      <span className="t-links">
                        <button className="btn btn-ghost btn-sm" disabled={!x.session_id || x.state !== 'in_progress'} onClick={() => setGrant(x)}>Grant extra time</button>
                        <button className="btn btn-ghost btn-sm" disabled={!x.session_id || x.state === 'voided'} onClick={() => setReset(x)}>Reset session</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}
      {grant && <ExtraTime sitting={grant} parts={detail.data?.parts ?? []} onClose={() => setGrant(null)} />}
      {reset && <Reset sitting={reset} onClose={() => setReset(null)} onDone={reload} />}
    </>
  )
}
