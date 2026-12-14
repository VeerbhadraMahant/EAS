import { useEffect } from 'react'
import { api } from '../lib/api'
import { ApiError } from '../lib/http'
import { Link } from '../lib/router'
import { PageHeader } from '../components/PageHeader'
import { Stat } from '../components/Stat'
import { ScoreBar } from '../components/ScoreBar'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { ErrorState, Section, fmtDate, fmtMs, fmtNum, pct, useFetch } from './ui'

export function Report({ sessionId }: { sessionId: string }) {
  const r = useFetch(() => api.sessions.report(sessionId), 'report-' + sessionId)
  const notReady = r.error instanceof ApiError && r.error.status === 404
  useEffect(() => {
    if (!notReady) return
    const t = setTimeout(r.reload, 3000)
    return () => clearTimeout(t)
  }, [notReady, r.error])

  if (notReady)
    return (
      <EmptyState title="Your report is being prepared">This page refreshes by itself every few seconds.</EmptyState>
    )
  if (r.error != null) return <ErrorState error={r.error} onRetry={r.reload} title="Could not load the report" />
  if (!r.data)
    return (
      <div className="stack" role="status" aria-busy="true" aria-label="Loading report">
        <Skeleton height={40} width="40%" />
        <Skeleton height={140} />
        <Skeleton height={200} />
      </div>
    )

  const d = r.data
  const s = d.strategy
  return (
    <div className="stack-lg">
      <Link to="/tests" className="meta">Back to tests</Link>
      <PageHeader
        title={d.test_title}
        subtitle={d.pattern_name + ' · Report generated ' + fmtDate(d.generated_at)}
        actions={<Link className="btn" to={'/review/' + sessionId}>Review your answers</Link>}
      />

      <section className="band-teal report-hero" aria-label="Score">
        <div className="container report-hero-inner">
          <div>
            <p className="eyebrow accent">Your score</p>
            <p className="display mono">
              {fmtNum(d.total_marks)} <span className="hero-max">/ {fmtNum(d.max_marks)}</span>
            </p>
          </div>
          {d.rank_in_batch && (
            <p className="lead">
              Rank <strong className="mono accent">{d.rank_in_batch.rank}</strong> of {d.rank_in_batch.of} in your batch
            </p>
          )}
        </div>
      </section>

      <div className="grid-stats">
        <Stat label="Accuracy" value={pct(d.accuracy)} hint="Correct out of attempted" />
        <Stat label="Attempt rate" value={pct(d.attempt_rate)} hint="Attempted out of all" />
        <Stat label="Correct" value={d.correct} />
        <Stat label="Incorrect" value={d.incorrect} />
        <Stat label="Unattempted" value={d.unattempted} />
      </div>

      <Section title="By subject">
        <div className="stack">
          {d.by_subject.map((x) => (
            <ScoreBar key={x.subject} label={x.subject} value={x.marks} max={x.max_marks} format={fmtNum} />
          ))}
        </div>
        <div className="table-wrap">
          <table className="table">
            <caption className="visually-hidden">Marks, answers and time by subject</caption>
            <thead>
              <tr>
                <th>Subject</th>
                <th className="num">Marks</th>
                <th className="num">Correct</th>
                <th className="num">Incorrect</th>
                <th className="num">Unattempted</th>
                <th className="num">Time</th>
              </tr>
            </thead>
            <tbody>
              {d.by_subject.map((x) => (
                <tr key={x.subject}>
                  <td>{x.subject}</td>
                  <td className="num">
                    {fmtNum(x.marks)} / {fmtNum(x.max_marks)}
                  </td>
                  <td className="num">{x.correct}</td>
                  <td className="num">{x.incorrect}</td>
                  <td className="num">{x.unattempted}</td>
                  <td className="num">{fmtMs(x.time_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Time by part">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Part</th>
                <th className="num">Time used</th>
                <th className="num">Allowed</th>
                <th>Share used</th>
              </tr>
            </thead>
            <tbody>
              {d.by_part.map((p) => (
                <tr key={p.ordinal}>
                  <td>
                    {p.ordinal}. {p.title}
                  </td>
                  <td className="num">{fmtMs(p.time_used_ms)}</td>
                  <td className="num">{fmtMs(p.duration_ms)}</td>
                  <td>
                    <div className="progress" role="meter" aria-label={'Part ' + p.ordinal + ' time used'} aria-valuemin={0} aria-valuemax={p.duration_ms} aria-valuenow={Math.min(p.time_used_ms, p.duration_ms)}>
                      <span style={{ '--value': p.duration_ms ? Math.min(1, p.time_used_ms / p.duration_ms) : 0 } as React.CSSProperties} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Strategy">
        <div className="grid-stats">
          {s.marks_lost_to_negative != null ? (
            <Stat label="Marks lost to wrong answers" value={fmtNum(s.marks_lost_to_negative)} hint={d.incorrect + ' incorrect answers'} />
          ) : s.marks_forgone_unattempted != null ? (
            <Stat label="Marks left unclaimed" value={fmtNum(s.marks_forgone_unattempted)} hint={d.unattempted + ' questions left blank'} />
          ) : null}
          <Stat label="Time on questions left blank" value={fmtMs(s.wasted_time_ms)} />
          <Stat label="Changes that helped" value={s.changes_helped} hint="Wrong to right" />
          <Stat label="Changes that hurt" value={s.changes_hurt} hint="Right to wrong" />
        </div>
        {s.notes.length > 0 && (
          <ul className="instructions">
            {s.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}
      </Section>

      {d.flags.length > 0 && (
        <details className="card">
          <summary>
            <strong>Session log</strong> <span className="meta">{d.flags.length} window and connection events</span>
          </summary>
          <ul className="instructions" style={{ marginTop: 'var(--space-3)' }}>
            {d.flags.map((f, i) => (
              <li key={i}>
                <span className="mono">{fmtDate(f.at)}</span> {f.type}
                {f.detail ? ': ' + f.detail : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
