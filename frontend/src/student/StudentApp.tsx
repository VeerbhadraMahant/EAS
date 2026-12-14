import { AppShell } from '../components/AppShell'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'

// Stub. The student agent replaces this with the real routes (see DESIGN.md, Routing).
export function StudentApp() {
  return (
    <AppShell
      roleLabel="Student"
      nav={[
        { to: '/tests', label: 'Tests' },
        { to: '/progress', label: 'Progress' },
      ]}
    >
      <PageHeader title="Tests" />
      <EmptyState title="Student pages are not built yet">The student workspace will appear here.</EmptyState>
    </AppShell>
  )
}
