import { AppShell } from '../components/AppShell'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/EmptyState'

// Stub. The teacher agent replaces this with the real routes (see DESIGN.md, Routing).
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
      <PageHeader title="Overview" />
      <EmptyState title="Teacher pages are not built yet">The teacher console will appear here.</EmptyState>
    </AppShell>
  )
}
