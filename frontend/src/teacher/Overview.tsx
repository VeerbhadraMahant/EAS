import { api } from '../lib/api'
import { Link } from '../lib/router'
import { Stat } from '../components/Stat'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { ErrorBlock, StaleNote, Table, TestStateBadge, fmtDateTime, fmtPct, useLoad } from './shared'

export function Overview() {
  const { data, error, loading, reload } = useLoad(api.teacher.overview, 'overview')

  return (
    <div className="stack-lg">
      <section className="band-teal t-band">
        <div className="row-between">
          <div>
            <p className="eyebrow accent">Institute</p>
            <h1>Overview</h1>
            <p className="meta">Who needs a call this week, and which tests to look at next.</p>
          </div>
          <Link to="/tests/new" className="btn">New test</Link>
        </div>
      </section>

      {error && !data && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !data && !error && (
        <div className="stack-lg"><Skeleton height={96} /><Skeleton height={200} /><Skeleton height={200} /></div>
      )}

      {data && (
        <>
          <div className="grid-stats">
            <Stat label="Students" value={data.students} />
            <Stat label="Batches" value={data.batches} />
            <Stat label="Published tests" value={data.tests_published} />
            <Stat label="Drafts" value={data.tests_draft} />
            <Stat label="Live now" value={data.live_now} />
          </div>

          <section className="stack" aria-labelledby="attn">
            <div className="t-section-head">
              <h2 id="attn">Needs attention</h2>
              <span className="meta">Largest drop between a student's last two tests</span>
            </div>
            {data.attention.length === 0 ? (
              <EmptyState title="No declines to flag">
                Needs two finished tests per student. Nobody has dropped between their last two.
              </EmptyState>
            ) : (
              <ul className="t-list">
                {data.attention.map((a) => (
                  <li key={a.student_id}>
                    <span>
                      <Link to={'/students/' + a.student_id}><strong>{a.name}</strong></Link>
                      <span className="meta"> &middot; {a.batch_name}</span>
                    </span>
                    <span className="row">
                      <span className="mono">{fmtPct(a.prev_pct)} to {fmtPct(a.last_pct)}</span>
                      <span className="badge badge-incorrect">Down {Math.round(a.prev_pct - a.last_pct)} pts</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="stack" aria-labelledby="recent">
            <div className="t-section-head">
              <h2 id="recent">Recent tests</h2>
              <Link to="/tests">All tests</Link>
            </div>
            {data.recent_tests.length === 0 ? (
              <EmptyState title="No tests yet" action={<Link to="/tests/new" className="btn">New test</Link>}>
                Create a test from a pattern, add questions, then assign it to batches.
              </EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr><th>Test</th><th>Status</th><th>Window opens</th><th className="num">Submitted</th><th>Open</th></tr>
                </thead>
                <tbody>
                  {data.recent_tests.map((t) => (
                    <tr key={t.id}>
                      <td><Link to={'/tests/' + t.id}>{t.title}</Link></td>
                      <td><TestStateBadge t={t} /></td>
                      <td>{fmtDateTime(t.window_open)}</td>
                      <td className="num">{t.submitted_count} / {t.assigned_count}</td>
                      <td>
                        <span className="t-links">
                          <Link to={'/tests/' + t.id + '/monitor'} className="btn btn-ghost btn-sm">Monitor</Link>
                          <Link to={'/tests/' + t.id + '/results'} className="btn btn-ghost btn-sm">Results</Link>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </section>
          <StaleNote error={error} />
        </>
      )}
    </div>
  )
}
