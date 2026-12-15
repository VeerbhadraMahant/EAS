import { useState, type FormEvent } from 'react'
import { ExamIllustration } from '../components/Illustrations'
import { ApiError } from '../lib/http'
import { useAuth } from '../lib/auth'
import type { Role } from '../lib/api'

export function Login() {
  const { login } = useAuth()
  const [role, setRole] = useState<Role>('student')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function pick(r: Role) {
    setRole(r)
    setUsername('')
    setError('')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await login(role, username.trim(), password)
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Sign in failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const teacher = role === 'teacher'

  return (
    <div className="login">
      <section className="login-band" aria-label="About Pariksha">
        <span className="wordmark">Pariksha</span>
        <div className="stack-lg">
          <h1>Computer-based mock tests for your coaching institute.</h1>
          <p>
            Upload your own JEE Main or MHT-CET papers and answer keys. Students sit them in Chrome from anywhere,
            with a separate clock for each part. You get a report for every test and a profile that sharpens as
            each student takes more.
          </p>
        </div>
        <ExamIllustration />
      </section>

      <section className="login-panel">
        <form className="login-form" onSubmit={submit}>
          <h2>Sign in</h2>

          <div className="segmented segmented-block" role="group" aria-label="Sign in as">
            <button type="button" aria-pressed={!teacher} onClick={() => pick('student')}>Student</button>
            <button type="button" aria-pressed={teacher} onClick={() => pick('teacher')}>Teacher</button>
          </div>

          <div className="field">
            <label className="label" htmlFor="username">{teacher ? 'Email' : 'Username'}</label>
            <input
              id="username"
              className="input"
              type={teacher ? 'email' : 'text'}
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              aria-invalid={error ? true : undefined}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="password">Password</label>
            <input
              id="password"
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
            />
          </div>

          {error && <p className="error-text" role="alert">{error}</p>}

          <button className="btn btn-block" type="submit" disabled={busy}>
            {busy ? 'Signing in' : 'Sign in'}
          </button>

          <p className="demo-note meta">
            Demo accounts. Student: <span className="mono">student1</span> / <span className="mono">demo1234</span>.
            Teacher: <span className="mono">teacher@demo.in</span> / <span className="mono">demo1234</span>.
          </p>
        </form>
      </section>
    </div>
  )
}
