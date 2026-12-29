import { DENY_AGENT, firstCrossing, stillOver } from './messages'

// Sessions are capped at 350K tokens (CLAUDE_CODE_AUTO_COMPACT_WINDOW), not the
// 1M model window, so the guard measures tokens. At 200K the main session starts
// the root handoff. At 262.5K (75% of the cap) it wraps up: Agent spawns are
// refused, the soft stop fires and auto-clear runs at the end of the turn.
export const CAP_TOKENS = 350_000
export const HANDOFF_TOKENS = 200_000
export const THRESHOLD_TOKENS = 262_500
export const SAVE_DEBOUNCE_MS = 5 * 60 * 1000

// GenAI/shared/workflow.md, "Context"; GenAI/scripts/handoff-show prints it at session start.
const HANDOFF_FILES = ['harness/root/handoff.md', 'harness/root/handoff-archive.md']
const SAVE_PATHS = ['session-state.md', '.state.md', 'agents/claimed/', 'memory/', 'MEMORY.md', 'log.md', ...HANDOFF_FILES]
const SAVE_COMMANDS = ['session-state.md', 'agents/claimed/', '.state.md']

// 'notify' once per crossing of HANDOFF_TOKENS; the soft stop owns THRESHOLD_TOKENS and above.
export type HandoffNudge = 'pass' | 'reset' | 'notify'
export const handoffNudge = (tokens: number | undefined, isNudged: boolean): HandoffNudge => {
  if (tokens === undefined) return 'pass'
  if (tokens < HANDOFF_TOKENS) return 'reset'
  return isNudged || tokens >= THRESHOLD_TOKENS ? 'pass' : 'notify'
}

// Percent of the 350K cap; above 100 only if compaction has not run yet.
export const capPercent = (tokens: number | undefined): number | undefined =>
  tokens === undefined ? undefined : (tokens / CAP_TOKENS) * 100

export type SoftStopCheck = {
  tokens?: number
  tool: string
  filePath?: string
  command?: string
  lastSavedMs?: number
  nowMs: number
  isNotified: boolean
  taskId?: string
}

export type SoftStop = { action: 'pass' } | { action: 'clear' } | { action: 'notify'; text: string }

// PreToolUse half: only Agent spawns are refused, so save workflows never stall.
export const guardAgent = (tokens: number | undefined, tool: string): string | undefined =>
  tool === 'Agent' && tokens !== undefined && tokens >= THRESHOLD_TOKENS ? DENY_AGENT : undefined

const isSaveCritical = (c: SoftStopCheck): boolean =>
  SAVE_PATHS.some(p => c.filePath?.includes(p)) ||
  (c.tool === 'Bash' && SAVE_COMMANDS.some(p => c.command?.includes(p)))

// PostToolUse half: one directive per crossing, a shorter re-fire while still over.
export const softStop = (c: SoftStopCheck): SoftStop => {
  if (c.tokens === undefined) return { action: 'pass' }
  if (c.tokens < THRESHOLD_TOKENS) return { action: 'clear' }
  if (isSaveCritical(c)) return { action: 'pass' }
  // A save in the last 5 minutes is probably a post-clear false positive.
  if (c.lastSavedMs !== undefined && c.nowMs - c.lastSavedMs <= SAVE_DEBOUNCE_MS) return { action: 'pass' }

  return { action: 'notify', text: (c.isNotified ? stillOver : firstCrossing)(c.taskId) }
}
