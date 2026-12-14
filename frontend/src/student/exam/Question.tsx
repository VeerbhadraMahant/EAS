import type { KeyboardEvent } from 'react'
import type { BundleQuestion } from '../../lib/api'
import { CloseIcon } from '../../icons'
import { keyFromEvent, keypadApply } from './logic'

export function QuestionBody({ q, images }: { q: BundleQuestion; images: Record<string, string> }) {
  return (
    <div className="q-text">
      {q.text && <p style={{ whiteSpace: 'pre-wrap', maxWidth: 'none' }}>{q.text}</p>}
      {q.image_url && <img className="q-img" src={images[q.image_url] ?? q.image_url} alt={'Figure for question ' + q.ordinal} />}
    </div>
  )
}

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', '-']
const KEY_LABEL: Record<string, string> = { '.': 'Decimal point', '-': 'Minus sign' }

/** On-screen keypad for numeric answers. The physical keyboard drives the same rules. */
export function Keypad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const press = (k: string) => onChange(keypadApply(value, k))
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const k = keyFromEvent(e.key)
    if (k && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      press(k)
    }
  }
  return (
    <div className="keypad">
      <label className="label" htmlFor="num-answer">
        Your answer
      </label>
      <input id="num-answer" className="input mono keypad-display" readOnly inputMode="none" value={value} placeholder="Type or tap digits" onKeyDown={onKey} autoComplete="off" />
      <div className="keypad-grid">
        {KEYS.map((k) => (
          <button key={k} className="btn btn-ghost keypad-key mono" onClick={() => press(k)} aria-label={KEY_LABEL[k] ?? k}>
            {k}
          </button>
        ))}
        <button className="btn btn-ghost keypad-key keypad-wide" onClick={() => press('back')}>
          Backspace
        </button>
        <button className="btn btn-ghost keypad-key keypad-wide" onClick={() => press('clear')}>
          <CloseIcon className="icon" /> Clear
        </button>
      </div>
    </div>
  )
}
