import { AppShell } from '../components/AppShell'
import { EmptyState } from '../components/EmptyState'
import { Link, useRoute } from '../lib/router'
import { Monitor } from './Monitor'
import { NewTest } from './NewTest'
import { Overview } from './Overview'
import { Results } from './Results'
import { SessionReport } from './SessionReport'
import { StudentDetail } from './StudentDetail'
import { Students } from './Students'
import { TestEditor } from './TestEditor'
import { TestsList } from './TestsList'
import './teacher.css'

function Page() {
  const [a, b, c] = useRoute().segments
  if (!a || (a === 'overview' && !b)) return <Overview />
  if (a === 'tests') {
    if (!b) return <TestsList />
    if (b === 'new' && !c) return <NewTest />
    if (!c) return <TestEditor key={b} id={b} />
    if (c === 'monitor') return <Monitor key={b} id={b} />
    if (c === 'results') return <Results key={b} id={b} />
  }
  if (a === 'students') return b ? <StudentDetail key={b} id={b} /> : <Students />
  if (a === 'sessions' && b && c === 'report') return <SessionReport key={b} id={b} />
  return (
    <EmptyState title="Page not found" action={<Link to="/overview" className="btn">Go to overview</Link>}>
      That address does not match anything in the teacher console.
    </EmptyState>
  )
}

export function TeacherApp() {
  return (
    <AppShell
      roleLabel="Teacher"
      nav={[
        { to: '/overview', label: 'Overview' },
        { to: '/tests', label: 'Tests' },
        { to: '/students', label: 'Students' },
      ]}
    >
      <Page />
    </AppShell>
  )
}
