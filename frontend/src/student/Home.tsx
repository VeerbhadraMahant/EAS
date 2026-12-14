import { api, type StudentTest } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Link } from '../lib/router'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { ErrorState, Section, fmtDate, fmtMinutes, fmtNum, useFetch } from './ui'

type Group = 'available' | 'upcoming' | 'completed' | 'closed'
const DONE = ['submitted', 'graded', 'reported']

// Display grouping only. The server enforces the window; a wrong local clock cannot open a closed test.
function groupOf(t: StudentTest, now: number): Group {
  if (t.session && DONE.includes(t.session.state)) return 'completed'
  if (now < Date.parse(t.window_open)) return 'upcoming'
  if (now > Date.parse(t.window_close)) return 'closed'
  return 'available'
}

export function Home() {
  const { user } = useAuth()
  const tests = useFetch(() => api.student.tests(), 'tests')
  // Scores come from the progress feed. If it fails the list still works without scores.
  const progress = useFetch(() => api.student.progress().catch(() => null), 'progress')

  const now = Date.now()
  const list = tests.data?.tests ?? []
  const by = (g: Group) => list.filter((t) => groupOf(t, now) === g)
  const available = by('available')
  const upcoming = by('upcoming').sort((a, b) => Date.parse(a.window_open) - Date.parse(b.window_open))
  const next = available[0] ?? upcoming[0]
  const scoreOf = (sessionId: string) => progress.data?.tests.find((x) => x.session_id === sessionId)

  return (
    <div className="stack-lg">
      <section className="band-teal bleed">
        <div className="container stack">
          <p className="eyebrow accent">{user?.batch_name ?? 'Student'}</p>
          <h1 className="display">Hello, {user?.name.split(' ')[0]}</h1>
          {tests.loading && !tests.data ? (
            <Skeleton height={24} width="50%" />
          ) : next ? (
            <div className="row">
              <p className="lead">
                {available[0] ? 'Next up: ' : 'Opens ' + fmtDate(next.window_open) + ': '}
                <strong>{next.title}</strong>
              </p>
              {available[0] && (
                <Link className="btn" to={'/tests/' + next.id}>
                  {next.session?.state === 'in_progress' ? 'Resume test' : 'Open test'}
                </Link>
              )}
            </div>
          ) : (
            <p className="lead">{tests.error ? 'We could not load your tests.' : 'No tests are scheduled for you right now.'}</p>
          )}
        </div>
      </section>

      {tests.loading && !tests.data && (
        <div className="grid" role="status" aria-busy="true" aria-label="Loading tests">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={150} />
          ))}
        </div>
      )}
      {tests.error != null && <ErrorState error={tests.error} onRetry={tests.reload} title="Could not load your tests" />}

      {tests.data && list.length === 0 && (
        <EmptyState title="No tests yet">Your teacher has not assigned a test to your batch. It will show up here.</EmptyState>
      )}

      {available.length > 0 && (
        <Section title="Available now" count={available.length}>
          <div className="grid">{available.map((t) => <TestCard key={t.id} t={t} />)}</div>
        </Section>
      )}
      {upcoming.length > 0 && (
        <Section title="Upcoming" count={upcoming.length}>
          <div className="grid">{upcoming.map((t) => <TestCard key={t.id} t={t} />)}</div>
        </Section>
      )}
      {by('completed').length > 0 && (
        <Section title="Completed" count={by('completed').length}>
          <div className="grid">
            {by('completed').map((t) => {
              const sc = t.session && scoreOf(t.session.id)
              return (
                <Link key={t.id} className="card card-link stack" to={'/report/' + t.session?.id}>
                  <h3 className="card-title">{t.title}</h3>
                  <p className="meta">{t.pattern_name}</p>
                  <div className="row-between">
                    {sc ? (
                      <span className="mono score-line">
                        {fmtNum(sc.total_marks)} / {fmtNum(sc.max_marks)}
                      </span>
                    ) : (
                      <span className="badge badge-submitted">Report being prepared</span>
                    )}
                    <span className="link-label">View report</span>
                  </div>
                </Link>
              )
            })}
          </div>
        </Section>
      )}
      {by('closed').length > 0 && (
        <Section title="Closed" count={by('closed').length}>
          <div className="grid">{by('closed').map((t) => <TestCard key={t.id} t={t} />)}</div>
        </Section>
      )}
    </div>
  )
}

function TestCard({ t }: { t: StudentTest }) {
  const open = groupOf(t, Date.now())
  const mins = t.parts.reduce((n, p) => n + p.duration_seconds, 0)
  return (
    <Link className="card card-link stack" to={'/tests/' + t.id}>
      <div className="row-between">
        <h3 className="card-title">{t.title}</h3>
        {t.session?.state === 'in_progress' ? (
          <span className="badge badge-warning">In progress</span>
        ) : open === 'available' ? (
          <span className="badge badge-live">Open now</span>
        ) : open === 'closed' ? (
          <span className="badge badge-draft">Closed</span>
        ) : null}
      </div>
      <p className="meta">{t.pattern_name}</p>
      <p className="meta mono">
        {t.total_questions} questions · {fmtNum(t.total_marks)} marks · {fmtMinutes(mins)}
      </p>
      <p className="meta">
        {open === 'upcoming' ? 'Opens ' + fmtDate(t.window_open) : open === 'closed' ? 'Closed ' + fmtDate(t.window_close) : 'Closes ' + fmtDate(t.window_close)}
      </p>
    </Link>
  )
}
