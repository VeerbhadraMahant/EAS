import { useState, type FormEvent } from 'react'
import { api, type Batch } from '../lib/api'
import { Link } from '../lib/router'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { SkeletonRows } from '../components/Skeleton'
import { useToast } from '../components/Toast'
import { Delta, ErrorBlock, Table, errMsg, fmtPct, useLoad } from './shared'

type Sort = 'name' | 'rank' | 'decline'

function NewBatch({ onClose, onDone }: { onClose: () => void; onDone: (b: Batch) => void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) { setError('Enter a batch name.'); return }
    setBusy(true)
    try { const b = await api.teacher.createBatch(name.trim()); toast('Batch created'); onDone(b); onClose() } catch (err) { setError(errMsg(err)); setBusy(false) }
  }

  return (
    <Dialog open onClose={onClose} title="New batch" footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn" type="submit" form="batch-form" disabled={busy}>Create batch</button></>}>
      <form id="batch-form" className="stack" onSubmit={submit} noValidate>
        <div className="field">
          <label className="label" htmlFor="b-name">Batch name</label>
          <input id="b-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="JEE 2027 morning" autoFocus aria-invalid={error ? true : undefined} />
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
      </form>
    </Dialog>
  )
}

function AddStudent({ batches, defaultBatch, onClose, onDone }: { batches: Batch[]; defaultBatch: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [f, setF] = useState({ name: '', roll_number: '', username: '', password: '', batch_id: defaultBatch || batches[0]?.id || '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (Object.values(f).some((v) => !v.trim())) { setError('Fill in every field.'); return }
    setBusy(true)
    setError(null)
    try {
      await api.teacher.createStudent({ ...f, name: f.name.trim(), roll_number: f.roll_number.trim(), username: f.username.trim() })
      toast(f.name.trim() + ' added')
      onDone()
      onClose()
    } catch (err) {
      setError(err instanceof Error && 'status' in err && (err as { status: number }).status === 409 ? 'That username is already taken. Choose another.' : errMsg(err))
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={onClose} title="Add student" footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn" type="submit" form="student-form" disabled={busy}>{busy ? 'Adding...' : 'Add student'}</button></>}>
      <form id="student-form" className="stack" onSubmit={submit} noValidate>
        <div className="field"><label className="label" htmlFor="s-name">Full name</label><input id="s-name" className="input" value={f.name} onChange={up('name')} autoFocus /></div>
        <div className="form-grid">
          <div className="field"><label className="label" htmlFor="s-roll">Roll number</label><input id="s-roll" className="input mono" value={f.roll_number} onChange={up('roll_number')} /></div>
          <div className="field">
            <label className="label" htmlFor="s-batch">Batch</label>
            <select id="s-batch" className="select" value={f.batch_id} onChange={up('batch_id')}>{batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </div>
        </div>
        <div className="form-grid">
          <div className="field"><label className="label" htmlFor="s-user">Username</label><input id="s-user" className="input" value={f.username} onChange={up('username')} autoCapitalize="none" autoComplete="off" /></div>
          <div className="field"><label className="label" htmlFor="s-pass">Password</label><input id="s-pass" className="input" type="password" value={f.password} onChange={up('password')} autoComplete="new-password" /></div>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Dialog>
  )
}

const change = (s: { last_pct: number | null; prev_pct: number | null }) => (s.last_pct != null && s.prev_pct != null ? s.last_pct - s.prev_pct : null)

export function Students() {
  const [batchId, setBatchId] = useState('')
  const [sort, setSort] = useState<Sort>('name')
  const [dialog, setDialog] = useState<'student' | 'batch' | null>(null)
  const batches = useLoad(api.teacher.batches, 'batches')
  const list = useLoad(() => api.teacher.students(batchId || undefined), 'students:' + batchId)

  const rows = [...(list.data?.students ?? [])].sort((a, b) => {
    if (sort === 'rank') return (b.avg_pct ?? -1) - (a.avg_pct ?? -1)
    if (sort === 'decline') return (change(a) ?? Infinity) - (change(b) ?? Infinity)
    return a.name.localeCompare(b.name, 'en-IN')
  })
  const bs = batches.data?.batches ?? []

  return (
    <>
      <PageHeader
        title="Students"
        subtitle="Averages use every finished test; change compares the last two."
        actions={<><button className="btn btn-ink" onClick={() => setDialog('batch')}>New batch</button><button className="btn" onClick={() => setDialog('student')} disabled={bs.length === 0}>Add student</button></>}
      />
      <div className="stack-lg">
        <div className="row-between">
          <div className="field">
            <label className="label" htmlFor="f-batch">Batch</label>
            <select id="f-batch" className="select" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
              <option value="">All batches</option>
              {bs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="segmented" role="group" aria-label="Sort students">
            {([['name', 'By name'], ['rank', 'By rank'], ['decline', 'By decline']] as [Sort, string][]).map(([k, l]) => (
              <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>
            ))}
          </div>
        </div>
        {batches.data && bs.length === 0 && <p className="meta">No batches yet. Create a batch before adding students.</p>}

        {list.error && <ErrorBlock message={list.error} onRetry={list.reload} />}
        {list.loading && !list.data && !list.error && <SkeletonRows rows={6} height={44} />}
        {list.data && rows.length === 0 && (
          <EmptyState title="No students here" action={bs.length ? <button className="btn" onClick={() => setDialog('student')}>Add student</button> : undefined}>
            {batchId ? 'This batch has no students yet.' : 'Add your first student to start assigning tests.'}
          </EmptyState>
        )}
        {rows.length > 0 && (
          <Table>
            <thead>
              <tr><th>Name</th><th>Roll number</th><th>Batch</th><th className="num">Tests taken</th><th className="num">Average</th><th className="num">Last</th><th>Change</th></tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td><Link to={'/students/' + s.id}>{s.name}</Link></td>
                  <td className="mono">{s.roll_number}</td>
                  <td>{s.batch_name}</td>
                  <td className="num">{s.tests_taken}</td>
                  <td className="num">{fmtPct(s.avg_pct)}</td>
                  <td className="num">{fmtPct(s.last_pct)}</td>
                  <td><Delta last={s.last_pct} prev={s.prev_pct} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
      {dialog === 'batch' && <NewBatch onClose={() => setDialog(null)} onDone={() => batches.reload()} />}
      {dialog === 'student' && <AddStudent batches={bs} defaultBatch={batchId} onClose={() => setDialog(null)} onDone={() => { void list.reload(); void batches.reload() }} />}
    </>
  )
}
