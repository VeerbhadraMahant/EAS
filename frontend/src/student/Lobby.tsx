import { useState } from 'react'
import { api } from '../lib/api'
import { Link, navigate } from '../lib/router'
import { PageHeader } from '../components/PageHeader'
import { Stat } from '../components/Stat'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { ErrorState, errorMessage, fmtDate, fmtMinutes, fmtNum, useFetch } from './ui'
import { lockRuleText } from './exam/logic'

const DONE = ['submitted', 'graded', 'reported']

export function Lobby({ testId }: { testId: string }) {
  const tests = useFetch(() => api.student.tests(), 'tests')
  const test = tests.data?.tests.find((t) => t.id === testId)
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (tests.loading && !tests.data)
    return (
      <div className="stack" role="status" aria-busy="true" aria-label="Loading test">
        <Skeleton height={40} width="50%" />
        <Skeleton height={120} />
        <Skeleton height={200} />
      </div>
    )
  if (tests.error != null) return <ErrorState error={tests.error} onRetry={tests.reload} />
  if (!test)
    return (
      <EmptyState title="Test not found" action={<Link className="btn" to="/tests">Back to tests</Link>}>
        This test is not assigned to you, or it was removed.
      </EmptyState>
    )

  const now = Date.now()
  const finished = !!test.session && DONE.includes(test.session.state)
  const notOpen = now < Date.parse(test.window_open)
  const closed = now > Date.parse(test.window_close) && !test.session
  const resuming = test.session?.state === 'in_progress'
  const total = test.parts.reduce((n, p) => n + p.duration_seconds, 0)
  const marking = [...new Map(test.parts.flatMap((p) => p.subjects).map((s) => [s.name, s])).values()]

  const start = async () => {
    setBusy(true)
    setErr(null)
    try {
      const s = await api.student.startSession(test.id)
      navigate('/exam/' + s.session_id)
    } catch (e) {
      setErr(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <div className="stack-lg">
      <Link to="/tests" className="meta">Back to tests</Link>
      <PageHeader title={test.title} subtitle={test.pattern_name + ' · Window: ' + fmtDate(test.window_open) + ' to ' + fmtDate(test.window_close)} />

      <div className="grid-stats">
        <Stat label="Questions" value={test.total_questions} />
        <Stat label="Total marks" value={fmtNum(test.total_marks)} />
        <Stat label="Total time" value={fmtMinutes(total)} hint={test.parts.length + (test.parts.length === 1 ? ' part' : ' parts')} />
      </div>

      <section className="stack" aria-labelledby="structure">
        <h2 className="section-title" id="structure">Paper structure</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Part</th>
                <th>Subjects</th>
                <th className="num">Questions</th>
                <th className="num">Duration</th>
                <th>Lock rule</th>
              </tr>
            </thead>
            <tbody>
              {test.parts.map((p) => (
                <tr key={p.ordinal}>
                  <td>
                    {p.ordinal}. {p.title}
                  </td>
                  <td>{p.subjects.map((s) => s.name).join(', ')}</td>
                  <td className="num">{p.question_count}</td>
                  <td className="num">{fmtMinutes(p.duration_seconds)}</td>
                  <td>{lockRuleText(p, test.parts.some((x) => x.ordinal > p.ordinal))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="stack" aria-labelledby="marking">
        <h2 className="section-title" id="marking">Marking scheme</h2>
        {marking.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th className="num">Correct</th>
                  <th className="num">Wrong</th>
                  <th className="num">Unattempted</th>
                </tr>
              </thead>
              <tbody>
                {marking.map((m) => (
                  <tr key={m.name}>
                    <td>{m.name}</td>
                    <td className="num">+{fmtNum(m.marks_correct)}</td>
                    <td className="num">{m.marks_wrong ? '-' + fmtNum(Math.abs(m.marks_wrong)) : '0'}</td>
                    <td className="num">0</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            The test is out of {fmtNum(test.total_marks)} marks. The marks for a correct and a wrong answer are shown at the top right of every question.
          </p>
        )}
      </section>

      <section className="stack" aria-labelledby="instructions">
        <h2 className="section-title" id="instructions">Instructions</h2>
        <ul className="instructions">
          <li>Each part has its own clock. It starts after that part's questions finish loading on your device.</li>
          <li>The clock keeps running if you lose internet or refresh the page. Reopen the test and you return to the same question with the correct time left.</li>
          <li>Your answers are saved on this device first, then sent to the server. The paper never waits for the network.</li>
          <li>When time runs out the part is submitted automatically.</li>
          <li>Keep this paper open in one window only. Opening it elsewhere ends it in this window.</li>
        </ul>
      </section>

      {finished ? (
        <div className="row">
          <Link className="btn" to={'/report/' + test.session?.id}>View report</Link>
        </div>
      ) : (
        <div className="stack lobby-start">
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I have read the instructions
          </label>
          <div className="row">
            <button className="btn" disabled={!agreed || busy || notOpen || closed} onClick={() => void start()}>
              {busy ? 'Starting' : resuming ? 'Resume test' : 'Start test'}
            </button>
            {notOpen && <span className="meta">Opens {fmtDate(test.window_open)}</span>}
            {closed && <span className="meta">This test has closed.</span>}
          </div>
          {err && <p className="error-text" role="alert">{err}</p>}
        </div>
      )}
    </div>
  )
}
