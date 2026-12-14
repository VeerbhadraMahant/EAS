import { api } from '../lib/api'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { ScoreBar } from '../components/ScoreBar'
import { Skeleton, SkeletonRows } from '../components/Skeleton'
import { Stat } from '../components/Stat'
import { ErrorBlock, Table, fmtDateTime, fmtMs, fmtNum, fmtRatio, useLoad } from './shared'

export function SessionReport({ id }: { id: string }) {
  const { data: r, error, loading, reload } = useLoad(() => api.teacher.sessionReport(id), 'report:' + id)
  if (error) return <ErrorBlock message={error === 'not_ready' ? 'This report is still being prepared. Try again in a minute.' : error} onRetry={reload} />
  if (loading || !r) return <div className="stack-lg"><Skeleton height={40} width="50%" /><Skeleton height={96} /><SkeletonRows rows={4} /></div>

  const st = r.strategy
  return (
    <>
      <PageHeader
        title={r.student_name}
        subtitle={r.test_title + ' - ' + r.pattern_name + '. Report version ' + r.version + ', made ' + fmtDateTime(r.generated_at) + '.'}
        actions={<button className="btn btn-ink" onClick={() => history.back()}>Back</button>}
      />
      <div className="stack-lg">
        <div className="grid-stats">
          <Stat label="Score" value={fmtNum(r.total_marks) + ' / ' + fmtNum(r.max_marks)} />
          <Stat label="Accuracy" value={fmtRatio(r.accuracy)} hint="Correct of attempted" />
          <Stat label="Attempted" value={fmtRatio(r.attempt_rate)} />
          <Stat label="Rank in batch" value={r.rank_in_batch ? r.rank_in_batch.rank + ' of ' + r.rank_in_batch.of : '-'} />
        </div>
        <div className="row">
          <span className="badge badge-correct">{r.correct} correct</span>
          <span className="badge badge-incorrect">{r.incorrect} incorrect</span>
          <span className="badge badge-unattempted">{r.unattempted} unattempted</span>
        </div>

        <section className="stack" aria-labelledby="subj">
          <h2 id="subj">Subjects</h2>
          <div className="card card-lift stack">
            {r.by_subject.map((s) => (
              <div key={s.subject} className="stack" style={{ gap: 'var(--space-1)' }}>
                <ScoreBar label={s.subject} value={s.marks} max={s.max_marks} format={fmtNum} />
                <p className="meta">{s.correct} correct, {s.incorrect} incorrect, {s.unattempted} unattempted. Time spent <span className="mono">{fmtMs(s.time_ms)}</span>.</p>
              </div>
            ))}
          </div>
        </section>

        <section className="stack" aria-labelledby="parts">
          <h2 id="parts">Time per part</h2>
          <div className="card card-lift stack">
            {r.by_part.map((p) => (
              <ScoreBar key={p.ordinal} label={'Part ' + p.ordinal + ': ' + p.title} value={p.time_used_ms} max={p.duration_ms} format={fmtMs} />
            ))}
          </div>
        </section>

        <section className="stack" aria-labelledby="strat">
          <h2 id="strat">Strategy</h2>
          <dl className="dl">
            {st.marks_lost_to_negative != null && <><dt>Marks lost to wrong answers</dt><dd className="mono">{fmtNum(st.marks_lost_to_negative)}</dd></>}
            {st.marks_forgone_unattempted != null && <><dt>Marks forgone on blanks</dt><dd className="mono">{fmtNum(st.marks_forgone_unattempted)}</dd></>}
            <dt>Time on questions left blank</dt><dd className="mono">{fmtMs(st.wasted_time_ms)}</dd>
            <dt>Answer changes that helped</dt><dd className="mono">{st.changes_helped}</dd>
            <dt>Answer changes that hurt</dt><dd className="mono">{st.changes_hurt}</dd>
          </dl>
          {st.notes.length > 0 && <ul>{st.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </section>

        <section className="stack" aria-labelledby="flags">
          <h2 id="flags">Proctor log</h2>
          <p className="meta">A browser cannot stop a student switching windows or leaving full screen. These entries are signals to look at, not proof of anything.</p>
          {r.flags.length === 0 ? (
            <EmptyState title="Nothing logged">No window, full screen or connection events were recorded in this sitting.</EmptyState>
          ) : (
            <Table>
              <thead><tr><th>Type</th><th>Time</th><th>Detail</th></tr></thead>
              <tbody>
                {r.flags.map((f, i) => (
                  <tr key={i}><td>{f.type.replace(/_/g, ' ')}</td><td>{fmtDateTime(f.at)}</td><td>{f.detail}</td></tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>
      </div>
    </>
  )
}
