import { api } from '../lib/api'
import { Link } from '../lib/router'
import { EmptyState } from '../components/EmptyState'
import { PageHeader } from '../components/PageHeader'
import { Skeleton, SkeletonRows } from '../components/Skeleton'
import { ErrorBlock, Table, fmtDate, fmtNum, fmtRatio, useLoad } from './shared'

function Trend({ points }: { points: number[] }) {
  const W = 560, H = 160, L = 34, R = 12, T = 12, B = 20
  const x = (i: number) => L + (i * (W - L - R)) / (points.length - 1)
  const y = (v: number) => T + (1 - v / 100) * (H - T - B)
  const label = 'Score trend over ' + points.length + ' tests, from ' + Math.round(points[0]) + '% to ' + Math.round(points[points.length - 1]) + '%.'
  return (
    <svg className="t-trend" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={label}>
      {[0, 50, 100].map((g) => (
        <g key={g}>
          <line className="t-trend-grid" x1={L} x2={W - R} y1={y(g)} y2={y(g)} />
          <text className="t-trend-text" x={L - 6} y={y(g) + 3} textAnchor="end">{g}</text>
        </g>
      ))}
      <polyline className="t-trend-line" points={points.map((p, i) => x(i) + ',' + y(p)).join(' ')} />
      {points.map((p, i) => <circle key={i} className="t-trend-dot" cx={x(i)} cy={y(p)} r={3} />)}
    </svg>
  )
}

export function StudentDetail({ id }: { id: string }) {
  const { data, error, loading, reload } = useLoad(() => api.teacher.student(id), 'student:' + id)
  if (error) return <ErrorBlock message={error} onRetry={reload} />
  if (loading || !data) return <div className="stack-lg"><Skeleton height={40} width="40%" /><SkeletonRows rows={4} height={44} /></div>

  const { student, history } = data
  const sorted = [...history].sort((a, b) => a.taken_at.localeCompare(b.taken_at))
  return (
    <>
      <PageHeader title={student.name} subtitle={<Link to="/students">All students</Link>} />
      <div className="stack-lg">
        <dl className="dl">
          <dt>Roll number</dt><dd className="mono">{student.roll_number}</dd>
          <dt>Username</dt><dd className="mono">{student.username}</dd>
          <dt>Batch</dt><dd>{student.batch_name ?? '-'}</dd>
          <dt>Tests taken</dt><dd className="mono">{history.length}</dd>
        </dl>

        {history.length === 0 ? (
          <EmptyState title="No tests taken yet">Their history and trend appear after the first submitted test.</EmptyState>
        ) : (
          <>
            <section className="stack" aria-labelledby="trend">
              <h2 id="trend">Score trend</h2>
              {sorted.length > 1 ? <Trend points={sorted.map((h) => h.accuracy * 100)} /> : <p className="meta">A trend needs at least two tests. Based on 1 test so far.</p>}
              <p className="meta">Accuracy per test, oldest to newest.</p>
            </section>
            <section className="stack" aria-labelledby="hist">
              <h2 id="hist">History</h2>
              <Table>
                <thead><tr><th>Test</th><th>Taken</th><th className="num">Marks</th><th className="num">Accuracy</th><th>Report</th></tr></thead>
                <tbody>
                  {[...sorted].reverse().map((h) => (
                    <tr key={h.session_id}>
                      <td>{h.test_title}</td>
                      <td>{fmtDate(h.taken_at)}</td>
                      <td className="num">{fmtNum(h.total_marks)} / {fmtNum(h.max_marks)}</td>
                      <td className="num">{fmtRatio(h.accuracy)}</td>
                      <td><Link to={'/sessions/' + h.session_id + '/report'}>View report</Link></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </section>
          </>
        )}
      </div>
    </>
  )
}
