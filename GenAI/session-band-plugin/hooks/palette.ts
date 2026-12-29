// Gruvbox Material Dark Soft, the retired shell line's ANSI-256 values as hex.
export const PALETTE = {
  peach: '#d7875f',
  green: '#a9b665',
  teal: '#87afaf',
  mauve: '#d787af',
  yellow: '#d8a657',
  red: '#d75f5f',
  orange: '#e78a4e',
  muted: '#878787',
} as const

export type Tone = keyof typeof PALETTE

// Context warns early: red from 70% of the 350K cap (245K), before the 75% wrap-up line (262.5K).
export const ctxTone = (pct: number): Tone =>
  pct >= 70 ? 'red' : pct >= 40 ? 'orange' : 'green'

export const limitTone = (pct: number): Tone =>
  pct >= 90 ? 'red' : pct >= 70 ? 'yellow' : 'green'
