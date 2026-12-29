const HANDOFF = '$HOME/.local/state/harness/root/handoff.md'

export const HANDOFF_START = `CONTEXT HANDOFF (200K of 350K tokens): Start the root handoff now.
Write ${HANDOFF} with the Write tool: goal, done, in progress, decisions, blocked, next steps.
Keep it at 8,000 characters or less; move old entries to handoff-archive.md in the same directory.
Then continue the work. At 262.5K the session wraps up and auto-clears.`

export const DENY_AGENT = `CONTEXT THRESHOLD (262.5K of 350K tokens): Agent spawns are blocked at this context level.
Finish the handoff in ${HANDOFF} and clear context first, then retry.`

export const STILL_OVER = `CONTEXT SOFT STOP (still 262.5K+): Finish the handoff in ${HANDOFF}, then ask the user to type /clear.`

export const FIRST_CROSSING = `CONTEXT SOFT STOP (262.5K+): Last tool completed. Context is at threshold.

1. Finish the root handoff in ${HANDOFF} now (8,000 characters or less).
2. Then ask the user to type /clear before further work.

Do not execute further tool calls unless they are part of saving session state
(handoff writes, git reads, memory writes).`
