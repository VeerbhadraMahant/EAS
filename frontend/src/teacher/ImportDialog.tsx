import { useMemo, useState } from 'react'
import { api, type QuestionInput, type TestDetail } from '../lib/api'
import { Dialog } from '../components/Dialog'
import { useToast } from '../components/Toast'
import { errMsg } from './shared'

/** Start line (1-based) of each element of the top-level array. Skips strings and nested values. */
export function elementLines(src: string): number[] {
  const lines: number[] = []
  let depth = 0, line = 1, inStr = false, esc = false, expectItem = false
  for (const ch of src) {
    if (ch === '\n') line++
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') { inStr = true; if (depth === 1 && expectItem) { lines.push(line); expectItem = false } continue }
    if (ch === '[' || ch === '{') {
      if (depth === 1 && expectItem) { lines.push(line); expectItem = false }
      depth++
      if (depth === 1) expectItem = true
    } else if (ch === ']' || ch === '}') depth--
    else if (ch === ',' && depth === 1) expectItem = true
    else if (depth === 1 && expectItem && !/\s/.test(ch)) { lines.push(line); expectItem = false }
  }
  return lines
}

function parseError(src: string, e: unknown): string {
  const m = String((e as Error).message)
  const l = /line (\d+)/.exec(m)
  if (l) return 'Not valid JSON near line ' + l[1] + '. Check commas and quotes.'
  const p = /position (\d+)/.exec(m)
  if (p) return 'Not valid JSON near line ' + (src.slice(0, Number(p[1])).split('\n').length) + '. Check commas and quotes.'
  return 'Not valid JSON. Check commas and quotes.'
}

export interface Checked { items: QuestionInput[]; errors: string[] }

export function check(src: string, test: TestDetail): Checked {
  if (!src.trim()) return { items: [], errors: [] }
  let data: unknown
  try { data = JSON.parse(src) } catch (e) { return { items: [], errors: [parseError(src, e)] } }
  if (!Array.isArray(data)) return { items: [], errors: ['Expected a JSON array of questions, starting with [.'] }
  const at = elementLines(src)
  const items: QuestionInput[] = []
  const errors: string[] = []
  data.forEach((raw, i) => {
    const where = 'Line ' + (at[i] ?? '?') + ', question ' + (i + 1) + ': '
    const q = raw as Record<string, unknown>
    if (!q || typeof q !== 'object' || Array.isArray(q)) { errors.push(where + 'expected an object.'); return }
    const part = test.parts.find((p) => p.ordinal === q.part_ordinal)
    if (!part) { errors.push(where + 'part_ordinal ' + String(q.part_ordinal) + ' does not exist in this test.'); return }
    const sub = part.subjects.find((s) => s.name === q.subject)
    if (!sub) { errors.push(where + 'subject "' + String(q.subject) + '" is not in part ' + part.ordinal + '. Use ' + part.subjects.map((s) => s.name).join(', ') + '.'); return }
    if (q.answer_type !== 'mcq_single' && q.answer_type !== 'numeric') { errors.push(where + 'answer_type must be "mcq_single" or "numeric".'); return }
    if (!sub.answer_types.includes(q.answer_type)) { errors.push(where + sub.name + ' does not allow ' + q.answer_type + '.'); return }
    if (typeof q.text !== 'string' || !q.text.trim()) { errors.push(where + 'text is empty.'); return }
    const item: QuestionInput = {
      part_ordinal: part.ordinal, subject: sub.name, text: q.text.trim(), answer_type: q.answer_type,
      image_url: typeof q.image_url === 'string' && q.image_url ? q.image_url : null,
      solution_text: typeof q.solution_text === 'string' && q.solution_text ? q.solution_text : null,
      options: [],
    }
    if (q.answer_type === 'mcq_single') {
      const o = q.options
      if (!Array.isArray(o) || o.length < 2 || o.some((x) => typeof x !== 'string' || !x.trim())) { errors.push(where + 'options must be a list of at least 2 non-empty strings.'); return }
      if (!Number.isInteger(q.correct_option) || (q.correct_option as number) < 0 || (q.correct_option as number) >= o.length) { errors.push(where + 'correct_option must be a position from 0 to ' + (o.length - 1) + '.'); return }
      item.options = o as string[]
      item.correct_option = q.correct_option as number
    } else {
      const n = typeof q.correct_value === 'string' && q.correct_value.trim() ? Number(q.correct_value) : q.correct_value
      if (typeof n !== 'number' || !Number.isFinite(n)) { errors.push(where + 'correct_value must be a number.'); return }
      item.correct_value = n
    }
    items.push(item)
  })
  return { items, errors }
}

const EXAMPLE = '[\n  {"part_ordinal": 1, "subject": "Physics", "text": "A body of mass 2 kg...", "answer_type": "mcq_single", "options": ["1", "2", "3", "4"], "correct_option": 1, "solution_text": ""}\n]'

export function ImportDialog({ test, onClose, onImported }: { test: TestDetail; onClose: () => void; onImported: (t: TestDetail) => void }) {
  const toast = useToast()
  const [src, setSrc] = useState('')
  const [busy, setBusy] = useState(false)
  const [apiError, setApiError] = useState<string | null>(null)
  const { items, errors } = useMemo(() => check(src, test), [src, test])

  const counts = new Map<string, number>()
  items.forEach((q) => counts.set('Part ' + q.part_ordinal + ', ' + q.subject, (counts.get('Part ' + q.part_ordinal + ', ' + q.subject) ?? 0) + 1))

  async function run() {
    setBusy(true)
    setApiError(null)
    try {
      const r = await api.teacher.importQuestions(test.id, items)
      toast('Imported ' + r.imported + ' questions')
      onImported(r.test)
      onClose()
    } catch (e) {
      setApiError(errMsg(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open onClose={onClose} title="Import questions from JSON"
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={run} disabled={busy || errors.length > 0 || items.length === 0}>
          {busy ? 'Importing...' : items.length ? 'Import ' + items.length + ' questions' : 'Import'}
        </button>
      </>}
    >
      <div className="stack">
        <div className="field">
          <label className="label" htmlFor="imp-src">Questions as a JSON array</label>
          <textarea id="imp-src" className="textarea t-json" value={src} onChange={(e) => setSrc(e.target.value)} placeholder={EXAMPLE} spellCheck={false} autoFocus />
          <p className="hint">Fields: part_ordinal, subject, text, answer_type, options, correct_option (0 is the first option), correct_value, solution_text.</p>
        </div>
        {errors.length > 0 && (
          <div role="alert" className="stack" style={{ gap: 'var(--space-1)' }}>
            <p className="error-text"><strong>{errors.length} {errors.length === 1 ? 'problem' : 'problems'} to fix</strong></p>
            <ul style={{ margin: 0, paddingLeft: 'var(--space-5)' }}>
              {errors.slice(0, 20).map((e, i) => <li key={i} className="error-text">{e}</li>)}
            </ul>
            {errors.length > 20 && <p className="meta">and {errors.length - 20} more.</p>}
          </div>
        )}
        {errors.length === 0 && items.length > 0 && (
          <div role="status">
            <p><strong>{items.length} questions ready to import</strong></p>
            <p className="meta">{[...counts].map(([k, v]) => k + ': ' + v).join('. ')}.</p>
          </div>
        )}
        {apiError && <p className="error-text" role="alert">{apiError}</p>}
      </div>
    </Dialog>
  )
}
