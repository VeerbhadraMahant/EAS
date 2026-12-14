import { useEffect } from 'react'
import { AppShell } from '../components/AppShell'
import { EmptyState } from '../components/EmptyState'
import { Link, navigate, useRoute } from '../lib/router'
import { Player } from './exam/Player'
import { Home } from './Home'
import { Lobby } from './Lobby'
import { Progress } from './Progress'
import { Report } from './Report'
import { Review } from './Review'
import './student.css'

export function StudentApp() {
  const { segments } = useRoute()
  const [page, id] = segments

  useEffect(() => {
    if (!page) navigate('/tests', true)
  }, [page])

  // The player is full screen: no app shell.
  if (page === 'exam' && id) return <Player key={id} sessionId={id} />

  let body
  if (!page || (page === 'tests' && !id)) body = <Home />
  else if (page === 'tests' && id) body = <Lobby key={id} testId={id} />
  else if (page === 'report' && id) body = <Report key={id} sessionId={id} />
  else if (page === 'review' && id) body = <Review key={id} sessionId={id} />
  else if (page === 'progress') body = <Progress />
  else
    body = (
      <EmptyState title="Page not found" action={<Link className="btn" to="/tests">Go to tests</Link>}>
        This address does not match anything in your workspace.
      </EmptyState>
    )

  return (
    <AppShell
      roleLabel="Student"
      nav={[
        { to: '/tests', label: 'Tests' },
        { to: '/progress', label: 'Progress' },
      ]}
    >
      {body}
    </AppShell>
  )
}
