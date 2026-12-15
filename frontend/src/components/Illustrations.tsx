// Flat line-art, 1.5px strokes, selective yellow and teal fills. Decorative, so aria-hidden.
import type { SVGProps } from 'react'

const INK = '#0d0129'
const CREAM = '#fffcf7'
const YELLOW = '#fae59b'
const TEAL = '#19615c'

/** Cream strokes on teal: a paper, a clock and a score chart. For the login band. */
export function ExamIllustration(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 440 300" fill="none" stroke={CREAM} strokeWidth="1.5" aria-hidden="true" {...props}>
      <rect x="40" y="30" width="190" height="240" fill={CREAM} />
      <path d="M62 62h92M62 84h140M62 106h120" stroke={INK} />
      <circle cx="68" cy="146" r="7" stroke={INK} fill={YELLOW} />
      <path d="M90 146h110" stroke={INK} />
      <circle cx="68" cy="176" r="7" stroke={INK} />
      <path d="M90 176h90" stroke={INK} />
      <circle cx="68" cy="206" r="7" stroke={INK} />
      <path d="M90 206h100" stroke={INK} />
      <rect x="250" y="60" width="150" height="110" fill={TEAL} />
      <rect x="272" y="124" width="22" height="30" fill={YELLOW} stroke={INK} />
      <rect x="306" y="100" width="22" height="54" fill={CREAM} stroke={INK} />
      <rect x="340" y="80" width="22" height="74" fill={YELLOW} stroke={INK} />
      <path d="M266 154h112" />
      <circle cx="325" cy="228" r="42" fill={TEAL} />
      <path d="M325 202v26l16 10" />
      <circle cx="238" cy="38" r="4" fill={YELLOW} stroke="none" />
      <circle cx="410" cy="212" r="5" fill={YELLOW} stroke="none" />
      <circle cx="386" cy="34" r="3" fill={CREAM} stroke="none" />
    </svg>
  )
}

/** Ink strokes on cream: an empty sheet with a pencil. For empty states. */
export function EmptyIllustration(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 200 140" fill="none" stroke={INK} strokeWidth="1.5" aria-hidden="true" {...props}>
      <rect x="44" y="14" width="96" height="112" fill="#ffffff" />
      <path d="M62 40h60M62 58h60M62 76h36" strokeDasharray="4 4" />
      <rect x="62" y="94" width="30" height="16" fill={YELLOW} />
      <path d="M150 104l22-60 10 4-22 60-12 6z" fill={TEAL} />
      <path d="M172 44l10 4" />
      <circle cx="30" cy="40" r="4" fill={YELLOW} stroke="none" />
      <circle cx="170" cy="120" r="3" fill={YELLOW} stroke="none" />
    </svg>
  )
}
