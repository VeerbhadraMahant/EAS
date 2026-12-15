import { useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { navigate } from '../lib/router'
import { useToast } from '../components/Toast'
import { PageHeader } from '../components/PageHeader'
import { Skeleton } from '../components/Skeleton'
import { ErrorBlock, errMsg, fmtDuration, localToIso, useLoad } from './shared'

export function NewTest() {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(api.teacher.patterns, 'patterns')
  const [title, setTitle] = useState('')
  const [patternId, setPatternId] = useState('')
  const [open, setOpen] = useState('')
  const [close, setClose] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const patterns = data?.patterns ?? []
  const pattern = patterns.find((p) => p.id === patternId)
  const badWindow = open && close && new Date(close) <= new Date(open)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !patternId || !open || !close || badWindow) {
      setFormError('Fill in the title, pattern and a window that closes after it opens.')
      return
    }
    setBusy(true)
    setFormError(null)
    try {
      const t = await api.teacher.createTest({ title: title.trim(), pattern_id: patternId, window_open: localToIso(open), window_close: localToIso(close) })
      toast('Test created. Add questions next.')
      navigate('/tests/' + t.id)
    } catch (err) {
      setFormError(errMsg(err))
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="New test" subtitle="Pick a pattern. Parts, timing and marking come from it." />
      {error && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !data && !error && <Skeleton height={320} />}
      {data && (
        <form className="form-grid" onSubmit={submit} noValidate>
          <div className="stack">
            <div className="field">
              <label className="label" htmlFor="nt-title">Title</label>
              <input id="nt-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Full syllabus test 4" autoFocus required />
            </div>
            <div className="field">
              <label className="label" htmlFor="nt-pattern">Pattern</label>
              <select id="nt-pattern" className="select" value={patternId} onChange={(e) => setPatternId(e.target.value)} required>
                <option value="">Choose a pattern</option>
                {patterns.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {patterns.length === 0 && <p className="hint">No patterns are set up for your institute yet.</p>}
            </div>
            <div className="field">
              <label className="label" htmlFor="nt-open">Window opens</label>
              <input id="nt-open" type="datetime-local" className="input" value={open} onChange={(e) => setOpen(e.target.value)} required />
            </div>
            <div className="field">
              <label className="label" htmlFor="nt-close">Window closes</label>
              <input id="nt-close" type="datetime-local" className="input" value={close} onChange={(e) => setClose(e.target.value)} aria-invalid={badWindow ? true : undefined} required />
              {badWindow && <p className="error-text">Closing time must be after opening time.</p>}
              <p className="hint">Students can start any time in this window. Each part then runs on its own clock.</p>
            </div>
            {formError && <p className="error-text" role="alert">{formError}</p>}
            <div><button className="btn" type="submit" disabled={busy}>{busy ? 'Creating...' : 'Create test'}</button></div>
          </div>

          <aside className="card card-lift stack" aria-live="polite">
            <h3 className="card-title">{pattern ? pattern.name : 'Pattern preview'}</h3>
            {!pattern && <p className="meta">Choose a pattern to see its parts, durations and marking.</p>}
            {pattern && (
              <>
                <p className="meta">{pattern.negative_marking ? 'Negative marking applies.' : 'No negative marking.'}</p>
                {pattern.parts.map((p) => (
                  <div key={p.ordinal} className="stack" style={{ gap: 'var(--space-2)' }}>
                    <p><strong>Part {p.ordinal}: {p.title}</strong> <span className="meta">{fmtDuration(p.duration_seconds)}{p.lock_on_exit ? ', locked after submit' : ''}</span></p>
                    <ul className="t-list">
                      {p.subjects.map((s) => (
                        <li key={s.name}>
                          <span>{s.name}</span>
                          <span className="meta mono">+{s.marks_correct} / {s.marks_wrong ? '-' + s.marks_wrong : '0'} &middot; {s.answer_types.map((a) => (a === 'mcq_single' ? 'MCQ' : 'Numeric')).join(', ')}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </>
            )}
          </aside>
        </form>
      )}
    </>
  )
}
