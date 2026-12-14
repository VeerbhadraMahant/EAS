import { useState } from 'react'
import { api, type TestDetail } from '../lib/api'
import { Link } from '../lib/router'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/Toast'
import { TrashIcon } from '../icons'
import { QuestionForm } from './QuestionForm'
import { ImportDialog } from './ImportDialog'
import { ErrorBlock, PageSkeleton, Table, TestStateBadge, errMsg, excerpt, fmtDateTime, fmtDuration, fmtNum, optionLetter, useLoad } from './shared'

function AssignDialog({ test, onClose, onDone }: { test: TestDetail; onClose: () => void; onDone: (t: TestDetail) => void }) {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(api.teacher.batches, 'batches')
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const batches = data?.batches ?? []
  // Batches are matched to the current assignment by name, which is all TestSummary carries.
  const sel = picked ?? new Set(batches.filter((b) => test.assigned_batches.includes(b.name)).map((b) => b.id))

  async function save() {
    setBusy(true)
    setSaveError(null)
    try {
      const t = await api.teacher.assign(test.id, [...sel])
      toast('Assigned to ' + t.assigned_batches.length + ' ' + (t.assigned_batches.length === 1 ? 'batch' : 'batches'))
      onDone(t)
      onClose()
    } catch (e) {
      setSaveError(errMsg(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open onClose={onClose} title="Assign to batches"
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy || loading || !!error}>{busy ? 'Saving...' : 'Save assignment'}</button>
      </>}
    >
      <div className="stack">
        {loading && <p className="meta" role="status">Loading batches...</p>}
        {error && <><p className="error-text" role="alert">{error}</p><div><button className="btn btn-ink btn-sm" onClick={reload}>Try again</button></div></>}
        {data && batches.length === 0 && <p className="meta">No batches yet. Create one from the Students page first.</p>}
        {batches.map((b) => (
          <label key={b.id} className="check">
            <input
              type="checkbox" checked={sel.has(b.id)}
              onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(b.id); else n.delete(b.id); setPicked(n) }}
            />
            {b.name} <span className="meta">{b.student_count ?? 0} students</span>
          </label>
        ))}
        {saveError && <p className="error-text" role="alert">{saveError}</p>}
      </div>
    </Dialog>
  )
}

export function TestEditor({ id }: { id: string }) {
  const toast = useToast()
  const { data: test, error, loading, reload, set } = useLoad(() => api.teacher.test(id), 'test:' + id)
  const [partOrd, setPartOrd] = useState<number | null>(null)
  const [subjectPick, setSubjectPick] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'assign' | 'import' | null>(null)
  const [busy, setBusy] = useState(false)

  if (error && !test) return <ErrorBlock message={error} onRetry={reload} />
  if (!test) return loading ? <PageSkeleton rows={6} /> : null

  const draft = test.state === 'draft'
  const part = test.parts.find((p) => p.ordinal === partOrd) ?? test.parts[0]
  const subject = part.subjects.find((s) => s.name === subjectPick)?.name ?? part.subjects[0].name
  const empty = test.parts.filter((p) => p.questions.length === 0)
  const reason = !draft ? null : empty.length ? 'Part ' + empty.map((p) => p.ordinal).join(', ') + ' has no questions.' : null
  const rows = part.questions.filter((q) => q.subject === subject)

  async function publish() {
    setBusy(true)
    try { set(await api.teacher.publish(id)); toast('Test published') } catch (e) { toast(errMsg(e), 'error') }
    setBusy(false)
  }
  async function remove(tqId: string, n: number) {
    try { set(await api.teacher.deleteQuestion(id, tqId)); toast('Question ' + n + ' deleted') } catch (e) { toast(errMsg(e), 'error') }
  }

  return (
    <>
      <PageHeader
        title={test.title}
        subtitle={<span className="row"><TestStateBadge t={test} /><span>{test.pattern_name}</span><span>&middot;</span><span>{fmtDateTime(test.window_open)} to {fmtDateTime(test.window_close)}</span></span>}
        actions={<>
          {!draft && <Link to={'/tests/' + id + '/monitor'} className="btn btn-ink">Live monitor</Link>}
          {!draft && <Link to={'/tests/' + id + '/results'} className="btn btn-ink">Results</Link>}
          <button className="btn btn-ink" onClick={() => setDialog('assign')}>Assign to batches</button>
          {draft && <button className="btn" onClick={publish} disabled={busy || !!reason}>Publish test</button>}
        </>}
      />
      <div className="stack-lg">
        <div className="row-between">
          <p className="meta">
            {test.question_count} questions, {fmtNum(test.total_marks)} marks.{' '}
            {test.assigned_batches.length ? 'Assigned to ' + test.assigned_batches.join(', ') + '.' : 'Not assigned to any batch yet.'}
          </p>
          {reason && <p className="error-text" role="status">Cannot publish yet: {reason}</p>}
        </div>

        {test.parts.length > 1 && (
          <div className="tabs" role="tablist" aria-label="Parts">
            {test.parts.map((p) => (
              <button key={p.ordinal} role="tab" className="tab" aria-selected={p.ordinal === part.ordinal} onClick={() => { setPartOrd(p.ordinal); setSubjectPick(null) }}>
                Part {p.ordinal}: {p.title} <span className="meta mono">{p.questions.length}</span>
              </button>
            ))}
          </div>
        )}
        <p className="meta">Part {part.ordinal}: {fmtDuration(part.duration_seconds)}{part.lock_on_exit ? ', locked once submitted' : ''}. {test.negative_marking ? 'Negative marking.' : 'No negative marking.'}</p>

        <div className="tabs" role="tablist" aria-label="Subjects">
          {part.subjects.map((s) => (
            <button key={s.name} role="tab" className="tab" aria-selected={s.name === subject} onClick={() => setSubjectPick(s.name)}>
              {s.name} <span className="meta mono">{part.questions.filter((q) => q.subject === s.name).length}</span>
            </button>
          ))}
        </div>

        <div className="stack">
          {rows.length === 0 ? (
            <EmptyState title={'No ' + subject + ' questions yet'}>
              {draft ? 'Add them below one at a time, or paste many with Import JSON.' : 'This test is published, so questions cannot be added.'}
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr><th className="num">No.</th><th>Question</th><th>Type</th><th>Key</th><th className="num">Marks</th>{draft && <th><span className="meta">Delete</span></th>}</tr>
              </thead>
              <tbody>
                {rows.map((q) => (
                  <tr key={q.test_question_id}>
                    <td className="num">{q.ordinal}</td>
                    <td className="t-excerpt">{excerpt(q.text, 90)}</td>
                    <td>{q.answer_type === 'mcq_single' ? 'MCQ' : 'Numeric'}</td>
                    <td className="mono">{q.answer_type === 'mcq_single' ? optionLetter(q.correct_option) : String(q.correct_value ?? '-')}</td>
                    <td className="num">+{q.marks_correct}{q.marks_wrong ? ' / -' + q.marks_wrong : ''}</td>
                    {draft && (
                      <td className="t-qrow-del">
                        <button className="btn btn-ghost btn-icon btn-sm" aria-label={'Delete question ' + q.ordinal} onClick={() => remove(q.test_question_id, q.ordinal)}><TrashIcon /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>

        {draft && (
          <>
            <div className="row-between">
              <h2>Add questions</h2>
              <button className="btn btn-ink btn-sm" onClick={() => setDialog('import')}>Import JSON</button>
            </div>
            <QuestionForm testId={id} part={part} subject={subject} onSubject={setSubjectPick} onSaved={set} />
          </>
        )}
      </div>

      {dialog === 'assign' && <AssignDialog test={test} onClose={() => setDialog(null)} onDone={set} />}
      {dialog === 'import' && <ImportDialog test={test} onClose={() => setDialog(null)} onImported={set} />}
    </>
  )
}
