import type { CSSProperties } from 'react'

/** Horizontal bar meter. value/max are in marks; negative values draw an empty red bar. */
export function ScoreBar({ label, value, max, format }: { label: string; value: number; max: number; format?: (n: number) => string }) {
  const fmt = format ?? ((n: number) => String(Math.round(n * 100) / 100))
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <div className={'score-bar' + (value < 0 ? ' score-bar-bad' : '')}>
      <div className="score-bar-head">
        <span className="label">{label}</span>
        <span className="mono">
          {fmt(value)} / {fmt(max)}
        </span>
      </div>
      <div className="progress" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.max(0, value)}>
        <span style={{ '--value': ratio } as CSSProperties} />
      </div>
    </div>
  )
}
