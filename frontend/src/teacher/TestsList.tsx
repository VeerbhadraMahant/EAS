import { api } from '../lib/api'
import { Link } from '../lib/router'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'
import { SkeletonRows } from '../components/Skeleton'
import { ErrorBlock, Table, TestStateBadge, fmtDateTime, fmtNum, useLoad } from './shared'

export function TestsList() {
  const { data, error, loading, reload } = useLoad(api.teacher.tests, 'tests')
  const tests = data?.tests

  return (
    <>
      <PageHeader
        title="Tests"
        subtitle="Every paper your institute has created."
        actions={<Link to="/tests/new" className="btn">New test</Link>}
      />
      {error && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !tests && !error && <SkeletonRows rows={6} height={44} />}
      {tests && tests.length === 0 && (
        <EmptyState title="No tests yet" action={<Link to="/tests/new" className="btn">New test</Link>}>
          Start from an exam pattern. A paper takes about 15 minutes to enter.
        </EmptyState>
      )}
      {tests && tests.length > 0 && (
        <Table>
          <thead>
            <tr>
              <th>Title</th><th>Pattern</th><th>Status</th><th>Window</th>
              <th className="num">Questions</th><th className="num">Marks</th><th>Batches</th><th className="num">Submitted</th>
            </tr>
          </thead>
          <tbody>
            {tests.map((t) => (
              <tr key={t.id}>
                <td><Link to={'/tests/' + t.id}>{t.title}</Link></td>
                <td>{t.pattern_name}</td>
                <td><TestStateBadge t={t} /></td>
                <td>{fmtDateTime(t.window_open)} to {fmtDateTime(t.window_close)}</td>
                <td className="num">{t.question_count}</td>
                <td className="num">{fmtNum(t.total_marks)}</td>
                <td>{t.assigned_batches.length ? t.assigned_batches.join(', ') : <span className="meta">None</span>}</td>
                <td className="num">{t.submitted_count} / {t.assigned_count}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  )
}
