import type { LocalAnswer } from '../../db'
import type { BundleQuestion } from '../../lib/api'
import { STATUS_LABEL, STATUS_ORDER, countStatuses, statusOf } from './logic'

export function Palette({ subject, questions, answers, current, onJump }: {
  subject: string
  questions: BundleQuestion[]
  answers: Record<string, LocalAnswer>
  current: string
  onJump: (id: string) => void
}) {
  const statuses = questions.map((q) => statusOf(answers[q.question_id]))
  const counts = countStatuses(statuses)
  return (
    <div className="stack">
      <h2 className="palette-title">{subject}</h2>
      <ul className="legend">
        {STATUS_ORDER.map((k) => (
          <li key={k}>
            <span className={'sw st-' + k} aria-hidden="true">
              {counts[k]}
            </span>
            <span>{STATUS_LABEL[k]}</span>
          </li>
        ))}
      </ul>
      <div className="palette">
        {questions.map((q, i) => (
          <button
            key={q.question_id}
            className={'pal st-' + statuses[i]}
            aria-current={q.question_id === current ? 'true' : undefined}
            aria-label={'Question ' + q.ordinal + ', ' + STATUS_LABEL[statuses[i]].toLowerCase()}
            onClick={() => onJump(q.question_id)}
          >
            {q.ordinal}
          </button>
        ))}
      </div>
    </div>
  )
}
