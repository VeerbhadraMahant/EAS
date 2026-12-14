import { api } from '../lib/api'
import { PageHeader } from '../components/PageHeader'
import { ScoreBar } from '../components/ScoreBar'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { Link } from '../lib/router'
import { ErrorState, Section, fmtDay, fmtNum, pct, useFetch } from './ui'

type Pt = { label: string; value: number }

// Plain SVG, no library. y is percent of maximum marks; x is test order, oldest first.
function TrendChart({ points }: { points: Pt[] }) {
  const W = 640, H = 220, L = 44, R = 16, T = 16, Bm = 32
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1))
  const y = (v: number) => T + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - T - Bm)
  const summary = 'Score trend over ' + points.length + ' tests: ' + points.map((p) => Math.round(p.value) + ' percent').join(', ')
  return (
    <svg className="chart" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={summary}>
      {[0, 25, 50, 75, 100].map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--ink)" strokeOpacity={g === 0 ? 1 : 0.15} />
          <text x={L - 8} y={y(g) + 4} textAnchor="end" fontSize="11" fontFamily="var(--font-mono)" fill="var(--ink-soft)">
            {g}%
          </text>
        </g>
      ))}
      <polyline fill="none" stroke="var(--teal)" strokeWidth="2.5" points={points.map((p, i) => x(i) + ',' + y(p.value)).join(' ')} />
      {points.map((p, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(p.value)} r="5" fill="var(--butter)" stroke="var(--ink)" strokeWidth="1.5">
            <title>{p.label + ': ' + Math.round(p.value) + '%'}</title>
          </circle>
          <text x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" fontFamily="var(--font-mono)" fill="var(--ink-soft)">
            {i + 1}
          </text>
        </g>
      ))}
    </svg>
  )
}

export function Progress() {
  const r = useFetch(() => api.student.progress(), 'progress')
  if (r.error != null) return <ErrorState error={r.error} onRetry={r.reload} title="Could not load your progress" />
  if (!r.data)
    return (
      <div className="stack" role="status" aria-busy="true" aria-label="Loading progress">
        <Skeleton height={40} width="40%" />
        <Skeleton height={240} />
        <Skeleton height={160} />
      </div>
    )

  const tests = [...r.data.tests].sort((a, b) => Date.parse(a.taken_at) - Date.parse(b.taken_at))
  if (tests.length === 0)
    return (
      <div className="stack-lg">
        <PageHeader title="Progress" />
        <EmptyState title="No finished tests yet" action={<Link className="btn" to="/tests">Go to tests</Link>}>
          Your trend and subject accuracy appear here after your first test.
        </EmptyState>
      </div>
    )
  const points = tests.map((t) => ({ label: t.test_title, value: t.max_marks ? (t.total_marks / t.max_marks) * 100 : 0 }))

  return (
    <div className="stack-lg">
      <PageHeader title="Progress" subtitle={'Based on ' + tests.length + (tests.length === 1 ? ' test' : ' tests')} />

      <Section title="Score trend">
        <div className="card card-lift">
          <TrendChart points={points} />
        </div>
        <div className="table-wrap">
          <table className="table">
            <caption className="visually-hidden">Scores for each test, oldest first</caption>
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Test</th>
                <th>Date</th>
                <th className="num">Score</th>
                <th className="num">Percent</th>
                <th className="num">Accuracy</th>
                <th>Report</th>
              </tr>
            </thead>
            <tbody>
              {tests.map((t, i) => (
                <tr key={t.session_id}>
                  <td className="num">{i + 1}</td>
                  <td>{t.test_title}</td>
                  <td>{fmtDay(t.taken_at)}</td>
                  <td className="num">
                    {fmtNum(t.total_marks)} / {fmtNum(t.max_marks)}
                  </td>
                  <td className="num">{Math.round(points[i].value)}%</td>
                  <td className="num">{pct(t.accuracy)}</td>
                  <td>
                    <Link to={'/report/' + t.session_id}>Open</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Accuracy by subject">
        {r.data.by_subject.length === 0 ? (
          <p className="meta">Subject accuracy shows once a test has been marked.</p>
        ) : (
          <div className="stack">
            {r.data.by_subject.map((s) => (
              <div key={s.subject} className="stack" style={{ gap: 'var(--space-1)' }}>
                <ScoreBar label={s.subject} value={s.accuracy * 100} max={100} format={(n) => Math.round(n) + '%'} />
                <p className="meta">
                  {s.correct} correct of {s.attempts} attempted, across {s.sample_tests} {s.sample_tests === 1 ? 'test' : 'tests'}
                </p>
              </div>
            ))}
          </div>
        )}
        {r.data.note && <p className="meta">{r.data.note}</p>}
      </Section>
    </div>
  )
}
