import { useRef, useState, type FormEvent } from 'react'
import { api, type AnswerType, type TestDetail } from '../lib/api'
import { useToast } from '../components/Toast'
import { errMsg } from './shared'

type Part = TestDetail['parts'][number]
const TYPE_LABEL: Record<AnswerType, string> = { mcq_single: 'Multiple choice', numeric: 'Numeric value' }
const BLANK = ['', '', '', '']

/** Stays open after save, keeps subject and answer type, returns focus to the question text. */
export function QuestionForm({ testId, part, subject, onSubject, onSaved }: {
  testId: string
  part: Part
  subject: string
  onSubject: (s: string) => void
  onSaved: (t: TestDetail) => void
}) {
  const toast = useToast()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const [typePref, setTypePref] = useState<AnswerType>('mcq_single')
  const [text, setText] = useState('')
  const [image, setImage] = useState('')
  const [opts, setOpts] = useState(BLANK)
  const [correct, setCorrect] = useState<number | null>(null)
  const [value, setValue] = useState('')
  const [solution, setSolution] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sub = part.subjects.find((s) => s.name === subject) ?? part.subjects[0]
  const type = sub.answer_types.includes(typePref) ? typePref : sub.answer_types[0]

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const num = Number(value)
    const problem =
      !text.trim() ? 'Enter the question text.'
      : type === 'mcq_single' && opts.some((o) => !o.trim()) ? 'Fill in all four options.'
      : type === 'mcq_single' && correct == null ? 'Mark the correct option.'
      : type === 'numeric' && (!value.trim() || !Number.isFinite(num)) ? 'Enter the correct value as a number.'
      : null
    if (problem) { setError(problem); return }
    setBusy(true)
    setError(null)
    try {
      const t = await api.teacher.addQuestion(testId, {
        part_ordinal: part.ordinal,
        subject: sub.name,
        text: text.trim(),
        image_url: image.trim() || null,
        answer_type: type,
        options: type === 'mcq_single' ? opts.map((o) => o.trim()) : [],
        correct_option: type === 'mcq_single' ? correct : null,
        correct_value: type === 'numeric' ? num : null,
        solution_text: solution.trim() || null,
      })
      onSaved(t)
      toast('Question added to ' + sub.name)
      setText(''); setImage(''); setOpts(BLANK); setCorrect(null); setValue(''); setSolution('')
      textRef.current?.focus()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card card-lift stack" onSubmit={submit} noValidate aria-label="Add question">
      <h3 className="card-title">Add question</h3>
      <div className="form-grid">
        <div className="field">
          <label className="label" htmlFor="q-subject">Subject</label>
          <select id="q-subject" className="select" value={sub.name} onChange={(e) => onSubject(e.target.value)}>
            {part.subjects.map((s) => <option key={s.name}>{s.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="q-type">Answer type</label>
          <select id="q-type" className="select" value={type} onChange={(e) => setTypePref(e.target.value as AnswerType)} disabled={sub.answer_types.length < 2}>
            {sub.answer_types.map((a) => <option key={a} value={a}>{TYPE_LABEL[a]}</option>)}
          </select>
        </div>
      </div>

      <div className="field">
        <label className="label" htmlFor="q-text">Question text</label>
        <textarea
          id="q-text" ref={textRef} className="textarea" rows={4} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit() }}
        />
        <p className="hint">Press Ctrl+Enter to save. The form stays open for the next question.</p>
      </div>

      <div className="field">
        <label className="label" htmlFor="q-image">Image URL (optional)</label>
        <input id="q-image" className="input" type="url" value={image} onChange={(e) => setImage(e.target.value)} placeholder="https://" />
      </div>

      {type === 'mcq_single' ? (
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label">Options. Select the correct one.</legend>
          <div className="t-opts">
            {opts.map((o, i) => (
              <div className="t-opt" key={i}>
                <label className="check">
                  <input type="radio" name="q-correct" checked={correct === i} onChange={() => setCorrect(i)} aria-label={'Option ' + String.fromCharCode(65 + i) + ' is correct'} />
                  <span className="mono">{String.fromCharCode(65 + i)}</span>
                </label>
                <input
                  className="input" aria-label={'Option ' + String.fromCharCode(65 + i)} value={o}
                  onChange={(e) => setOpts(opts.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </div>
            ))}
          </div>
        </fieldset>
      ) : (
        <div className="field">
          <label className="label" htmlFor="q-value">Correct value</label>
          <input id="q-value" className="input mono" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
      )}

      <div className="field">
        <label className="label" htmlFor="q-sol">Solution (optional)</label>
        <textarea id="q-sol" className="textarea" rows={2} value={solution} onChange={(e) => setSolution(e.target.value)} />
        <p className="hint">Students see this only after their report is ready.</p>
      </div>

      {error && <p className="error-text" role="alert">{error}</p>}
      <div><button className="btn" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Add question'}</button></div>
    </form>
  )
}
