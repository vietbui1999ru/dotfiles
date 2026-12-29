/** The one set of outcome rules: pueue, Pi's log and the saved check record. */

export type CheckRecord = {
  /** `blocked`: the checks could not run, for the reason in `reason`. */
  phase: 'checking' | 'done' | 'blocked'
  commit: string
  diffHash: string
  specStatus: 'approved' | 'none' | 'manual-only'
  passed?: boolean
  reason?: string
  round: number
  steered: boolean
}

export type OutcomeInputs = {
  pueue: { state: 'Queued' | 'Running' | 'Paused' | 'Stashed' | 'Done' | 'Failed' | 'Killed' | 'Other'; exit?: number }
  /** herdr agent_status; undefined when there is no pane. */
  agentStatus?: string
  /** now minus the session log's last write. */
  logAgeMs?: number
  check?: CheckRecord
  head?: { commit: string; diffHash: string }
}

export type Outcome = 'queued' | 'running' | 'stuck' | 'killed' | 'failed' | 'checking' | 'fixing'
  | 'checks failed' | 'checks could not run' | 'checks stale' | 'checks passed' | 'finished, manual checks only' | 'finished, no spec' | 'finished'

export type OutcomeTone = 'green' | 'red' | 'yellow' | 'muted'

export type DerivedOutcome = {
  outcome: Outcome
  round?: number
  /** Why the checks could not run. */
  reason?: string
  tone: OutcomeTone
}

/** Ten minutes without a session-log write. */
export const STUCK_MS = 600_000

/**
 * The uncommitted state's hash, shared by `scripts/pi-checks` and the Monitor.
 * Two FNV-1a streams over the diff text: stable across processes and cheap
 * enough to recompute on a redraw.
 */
export const diffHash = (text: string): string => {
  let first = 0x811c9dc5
  let second = 0x9e3779b1
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193) >>> 0
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0
  }
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`
}

const toneOf = (outcome: Outcome): OutcomeTone => {
  if (outcome === 'checks passed') return 'green'
  if (outcome === 'failed' || outcome === 'checks failed' || outcome === 'checks could not run' || outcome === 'stuck') return 'red'
  if (outcome === 'checking' || outcome === 'fixing' || outcome === 'checks stale') return 'yellow'
  return 'muted'
}

const current = (check: CheckRecord, head: OutcomeInputs['head']): boolean =>
  head !== undefined && check.commit === head.commit && check.diffHash === head.diffHash

export const deriveOutcome = (input: OutcomeInputs): DerivedOutcome => {
  const { pueue, check } = input
  const derive = (outcome: Outcome, round?: number): DerivedOutcome => ({
    outcome,
    ...(round !== undefined ? { round } : {}),
    tone: toneOf(outcome),
  })
  // 1. pueue's own non-run states.
  if (pueue.state === 'Queued' || pueue.state === 'Paused') return derive('queued')
  if (pueue.state === 'Killed') return derive('killed')
  // 2. A crash.
  if (pueue.state === 'Failed') return derive('failed')
  // 3. The automatic check is running.
  if (check?.phase === 'checking') return derive('checking')
  // The checks could not run on this commit; the diff may be unknown, so only the commit counts.
  if (check?.phase === 'blocked' && check.commit === input.head?.commit) {
    return { ...derive('checks could not run'), ...(check.reason ? { reason: check.reason } : {}) }
  }
  // 4. A saved result for exactly this worktree state.
  if (check?.phase === 'done' && current(check, input.head)) {
    if (check.specStatus === 'none') return derive('finished, no spec')
    if (check.specStatus === 'manual-only') return derive('finished, manual checks only')
    if (check.passed) return derive('checks passed')
    // Steered means failures went back into Pi, so Pi is still working them.
    if (check.steered) return derive('fixing', check.round)
    return derive('checks failed')
  }
  // 5. Still running: silent for ten minutes while Pi works, or no herdr pane to ask.
  if (pueue.state === 'Running') {
    const silent = input.logAgeMs !== undefined && input.logAgeMs >= STUCK_MS
    const working = input.agentStatus === undefined || input.agentStatus === 'working'
    return derive(silent && working ? 'stuck' : 'running')
  }
  // 6. A result exists, but the worktree has moved on since.
  if (check) return derive('checks stale')
  // 7. Finished with no record yet, for example a run from before this change.
  return derive('finished')
}
