import { useState } from 'react'
import { api, type ReviewQuestion } from '../lib/api'
import { ApiError } from '../lib/http'
import { Link } from '../lib/router'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { ErrorState, fmtMs, fmtNum, useFetch } from './ui'

type Filter = 'all' | 'incorrect' | 'unattempted'
const OUTCOME = { correct: 'Correct', incorrect: 'Incorrect', unattempted: 'Unattempted' } as const

export function Review({ sessionId }: { sessionId: string }) {
  const r = useFetch(() => api.sessions.review(sessionId), 'review-' + sessionId)
  const [filter, setFilter] = useState<Filter>('all')
  const [subject, setSubject] = useState('')

  if (r.error instanceof ApiError && r.error.status === 403)
    return (
      <EmptyState title="Review is not open yet" action={<button className="btn" onClick={r.reload}>Check again</button>}>
        Answers and solutions open once your paper is marked. That usually takes a minute.
      </EmptyState>
    )
  if (r.error != null) return <ErrorState error={r.error} onRetry={r.reload} title="Could not load the review" />
  if (!r.data)
    return (
      <div className="stack" role="status" aria-busy="true" aria-label="Loading review">
        <Skeleton height={40} width="40%" />
        <Skeleton height={160} />
        <Skeleton height={160} />
      </div>
    )

  const all = r.data.questions
  const subjects = [...new Set(all.map((q) => q.subject))]
  const shown = all.filter((q) => (filter === 'all' || q.outcome === filter) && (!subject || q.subject === subject))
  const n = (f: Filter) => (f === 'all' ? all.length : all.filter((q) => q.outcome === f).length)

  return (
    <div className="stack-lg">
      <Link to={'/report/' + sessionId} className="meta">Back to report</Link>
      <PageHeader title="Review your answers" subtitle={shown.length + ' of ' + all.length + ' questions shown'} />

      <div className="row filters">
        <div className="segmented" role="group" aria-label="Filter by outcome">
          {(['all', 'incorrect', 'unattempted'] as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : OUTCOME[f]} <span className="mono">{n(f)}</span>
            </button>
          ))}
        </div>
        <div className="field">
          <label className="visually-hidden" htmlFor="rv-subject">Subject</label>
          <select id="rv-subject" className="select" value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">All subjects</option>
            {subjects.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No questions match">Try a different filter.</EmptyState>
      ) : (
        <ol className="stack review-list">
          {shown.map((q) => (
            <li key={q.question_id}>
              <QuestionCard q={q} />
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function QuestionCard({ q }: { q: ReviewQuestion }) {
  return (
    <article className="card card-lift stack" aria-label={'Question ' + q.ordinal}>
      <div className="row-between">
        <h2 className="card-title">
          Question {q.ordinal} <span className="meta">{q.subject}</span>
        </h2>
        <div className="row">
          <span className={'badge badge-' + q.outcome}>{OUTCOME[q.outcome]}</span>
          <span className="mono">{q.marks_awarded > 0 ? '+' : ''}{fmtNum(q.marks_awarded)}</span>
          <span className="meta mono">{fmtMs(q.time_ms)}</span>
        </div>
      </div>
      {q.text && <p style={{ whiteSpace: 'pre-wrap', maxWidth: 'none' }}>{q.text}</p>}
      {q.image_url && <img className="q-img" src={q.image_url} alt={'Figure for question ' + q.ordinal} />}

      {q.answer_type === 'numeric' ? (
        <dl className="dl">
          <dt>Your answer</dt>
          <dd className="mono">{q.entered_value ?? 'Not answered'}</dd>
          <dt>Correct answer</dt>
          <dd className="mono">{q.correct_value ?? ''}</dd>
        </dl>
      ) : (
        <ul className="rv-opts">
          {q.options.map((o) => {
            const yours = q.selected_option === o.ordinal
            const right = q.correct_option === o.ordinal
            return (
              <li key={o.ordinal} className={'rv-opt' + (right ? ' rv-opt-correct' : yours ? ' rv-opt-wrong' : '')}>
                <span className="mono">{String.fromCharCode(65 + o.ordinal)}</span>
                <span className="rv-opt-text">{o.text}</span>
                <span className="rv-tags">
                  {yours && <strong>Your answer</strong>}
                  {right && <strong>Correct answer</strong>}
                </span>
              </li>
            )
          })}
          {q.selected_option == null && <li className="meta">You did not answer this question.</li>}
        </ul>
      )}

      {q.solution_text && (
        <div className="solution">
          <h3>Solution</h3>
          <p style={{ whiteSpace: 'pre-wrap', maxWidth: 'none' }}>{q.solution_text}</p>
        </div>
      )}
    </article>
  )
}
