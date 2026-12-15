import { useState } from 'react'
import { api } from '../lib/api'
import { Link } from '../lib/router'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { ScoreBar } from '../components/ScoreBar'
import { SkeletonRows } from '../components/Skeleton'
import { ErrorBlock, Table, TestStateBadge, excerpt, fmtNum, fmtRatio, optionLetter, useLoad } from './shared'

const FIRST = 10

export function Results({ id }: { id: string }) {
  const { data, error, loading, reload } = useLoad(() => api.teacher.results(id), 'results:' + id)
  const [all, setAll] = useState(false)
  const n = data?.students.length ?? 0

  return (
    <>
      <PageHeader
        title={data ? 'Results: ' + data.test.title : 'Results'}
        subtitle={data ? <span className="row"><TestStateBadge t={data.test} /><span>{n} {n === 1 ? 'student' : 'students'} submitted of {data.test.assigned_count} assigned.</span></span> : undefined}
        actions={<><Link to={'/tests/' + id} className="btn btn-ink">Test</Link><Link to={'/tests/' + id + '/monitor'} className="btn btn-ink">Monitor</Link></>}
      />
      {error && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !data && !error && <SkeletonRows rows={8} height={44} />}
      {data && n === 0 && (
        <EmptyState title="No results yet">Results appear here once students submit and their sittings are graded.</EmptyState>
      )}
      {data && n > 0 && (
        <div className="stack-lg">
          <section className="stack" aria-labelledby="reteach">
            <div className="t-section-head">
              <h2 id="reteach">What to re-teach</h2>
              <span className="meta">Lowest accuracy first, from {n} {n === 1 ? 'sitting' : 'sittings'}</span>
            </div>
            <Table>
              <thead>
                <tr>
                  <th className="num">No.</th><th>Subject</th><th>Question</th><th className="num">Accuracy</th><th className="num">Attempted</th>
                  <th className="num">Correct</th><th className="num">Common wrong</th>
                </tr>
              </thead>
              <tbody>
                {(all ? data.items : data.items.slice(0, FIRST)).map((q) => (
                  <tr key={q.test_question_id}>
                    <td className="num">{q.ordinal}</td>
                    <td>{q.subject}</td>
                    <td className="t-excerpt">{excerpt(q.text, 90)}</td>
                    <td className="num">{fmtRatio(q.accuracy)}</td>
                    <td className="num">{fmtRatio(q.attempt_rate)}</td>
                    <td className="num">{q.correct_option != null ? optionLetter(q.correct_option) : (q.correct_value ?? '-')}</td>
                    <td className="num">{optionLetter(q.most_common_wrong)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {data.items.length > FIRST && (
              <div><button className="btn btn-ghost" onClick={() => setAll(!all)}>{all ? 'Show the 10 lowest only' : 'Show all ' + data.items.length + ' questions'}</button></div>
            )}
          </section>

          <section className="stack" aria-labelledby="subj">
            <h2 id="subj">Subject averages</h2>
            <div className="card card-lift stack">
              {data.subjects.map((s) => <ScoreBar key={s.subject} label={s.subject} value={s.avg_marks} max={s.max_marks} format={fmtNum} />)}
            </div>
          </section>

          <section className="stack" aria-labelledby="rank">
            <h2 id="rank">Ranking</h2>
            <Table>
              <thead>
                <tr><th className="num">Rank</th><th>Student</th><th>Batch</th><th className="num">Marks</th><th className="num">Accuracy</th><th>Report</th></tr>
              </thead>
              <tbody>
                {data.students.map((s) => (
                  <tr key={s.session_id}>
                    <td className="num">{s.rank}</td>
                    <td><Link to={'/students/' + s.student_id}>{s.name}</Link></td>
                    <td>{s.batch_name}</td>
                    <td className="num">{fmtNum(s.total_marks)} / {fmtNum(s.max_marks)}</td>
                    <td className="num">{fmtRatio(s.accuracy)}</td>
                    <td><Link to={'/sessions/' + s.session_id + '/report'}>View report</Link></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </section>
        </div>
      )}
    </>
  )
}
