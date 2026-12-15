import { ErrorBoundary } from './ErrorBoundary'
import { Login } from './auth/Login'
import { Skeleton } from './components/Skeleton'
import { ToastProvider } from './components/Toast'
import { AuthProvider, useAuth } from './lib/auth'
import { StudentApp } from './student/StudentApp'
import { TeacherApp } from './teacher/TeacherApp'

function Root() {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="container page stack" role="status" aria-busy="true" aria-label="Loading">
        <Skeleton height={40} width="40%" />
        <Skeleton height={120} />
        <Skeleton height={120} />
      </div>
    )
  }
  if (!user) return <Login />
  return user.role === 'teacher' ? <TeacherApp /> : <StudentApp />
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <AppBoundary />
      </ToastProvider>
    </AuthProvider>
  )
}

// Inside AuthProvider so the boundary resets when the user changes.
function AppBoundary() {
  const { user } = useAuth()
  return (
    <ErrorBoundary resetKey={user?.id ?? 'anonymous'}>
      <Root />
    </ErrorBoundary>
  )
}
