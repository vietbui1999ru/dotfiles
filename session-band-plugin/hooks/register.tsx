import { atom, read, update, type EngineInterface, type Register } from 'claude-code'

import type { Usage } from '../types'
import { drawBand } from './band'
import { captureSession, register as registerBlast } from './blast'
import { register as registerClear } from './clear'
import { autoClearFailed, endOfTurn, onCompact } from './auto-clear.tsx'
import { register as registerHandoff } from './handoff.tsx'
import { register as registerHistory } from './history.tsx'
import { register as registerPane } from './pane.tsx'
import { refreshSendIt, register as registerSendIt } from './send-it.tsx'
import { register as registerWorktrees } from './worktree-pane.tsx'
import { register as registerDraftPrs } from './draft-prs.tsx'
import { register as registerFocusPane } from './focus-pane.tsx'
import { PANE as BLOCKS_PANE, register as registerSafetyBlocks } from './safety-blocks.tsx'
import { loadSessionBlocks, pendingCount } from './safety-blocks'
import { onSessionStart as lifecycleSessionStart, register as registerLifecycle } from './lifecycle.tsx'
import { register as registerGates } from './gates.tsx'
import { captureSpecSession, onSpecReadySessionStart } from './spec-ready.tsx'
import { register as registerReviewPane, startReviewAnswers } from './review-pane.tsx'
import { setTurn } from './review-land'
import { register as registerReviewTouch } from './review-touch'
import { deliverOwn, startDelivery } from './review-deliver'
import { register as registerReviewReply, registerTool as registerReviewReplyTool } from './review-reply'
import { ensureSessionBase } from './review-touch'
import { summarize, type TrackedTask } from './handoff'
import type { PiProgress } from './pisession'
import { parsePending, pendingRecordFor, reviewState, type ReviewState } from './review'
import { shortDir, shortModel, whole } from './format'
import { toSnapshot, type GitFacts } from './git'
import { toRepoInfo, type RepoInfo } from './repo'
import { drawnPath, heartbeatBody, heartbeatPath, HEARTBEAT_INTERVAL_MS } from './heartbeat'
import { openForSession, parseAlerts } from './mistake-alerts'
import { capPercent, guardAgent, handoffNudge, softStop, type SoftStopCheck } from './threshold'
import { HANDOFF_START } from './messages'

const usage = atom({ plugin: 'session-band', key: 'usage' } as const, {})
const tick = atom({ plugin: 'session-band', key: 'tick' } as const, 0)
const git = atom({ plugin: 'session-band', key: 'git' } as const, null)
const outputStyle = atom({ plugin: 'session-band', key: 'outputStyle' } as const, null)
const isNotified = atom({ plugin: 'session-band', key: 'isNotified' } as const, false)
const isHandoffNudged = atom({ plugin: 'session-band', key: 'isHandoffNudged' } as const, false)
const handoff =atom({ plugin: 'session-band', key: 'handoff' } as const, { tasks: [] as TrackedTask[], available: true })
const progress = atom({ plugin: 'session-band', key: 'progress' } as const, {} as Record<number, PiProgress>)

const asWhole = (percent: number | undefined) => (percent === undefined ? undefined : whole(percent))

const measuredUsage = (context: { tokens?: number }, rateLimits: readonly { kind: string; percentUsed: number }[]): Usage => ({
  ctx: asWhole(capPercent(context.tokens)),
  five: asWhole(rateLimits.find(limit => limit.kind === 'five_hour')?.percentUsed),
  seven: asWhole(rateLimits.find(limit => limit.kind === 'seven_day')?.percentUsed),
})

const refreshGit = async ($: EngineInterface) => {
  const cwd = await $.session.cwd()
  const run = async (args: string[]) => {
    const r = await $.process.run(['git', '-C', cwd, '--no-optional-locks', ...args])
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  }
  const branch = await run(['branch', '--show-current'])
  let facts: GitFacts = { isDirty: false }

  if (branch) {
    const [unstaged, staged, upstream, stash, gitDir, common] = await Promise.all([
      $.process.run(['git', '-C', cwd, '--no-optional-locks', 'diff', '--quiet']),
      $.process.run(['git', '-C', cwd, '--no-optional-locks', 'diff', '--cached', '--quiet']),
      run(['rev-parse', '--abbrev-ref', `${branch}@{upstream}`]),
      run(['stash', 'list']),
      run(['rev-parse', '--absolute-git-dir']),
      run(['rev-parse', '--path-format=absolute', '--git-common-dir']),
    ])
    const counts = upstream ? await run(['rev-list', '--left-right', '--count', `${upstream}...HEAD`]) : undefined
    facts = { branch, isDirty: unstaged.exitCode !== 0 || staged.exitCode !== 0, upstream, counts, stash, gitDir, common }
  }

  await update($, git, () => toSnapshot(facts))
}

const resolveRepo = async ($: EngineInterface): Promise<RepoInfo> => {
  const out = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'])
  const [top, common] = out.stdout.trim().split('\n')

  if (out.exitCode !== 0 || !top || !common) return {}

  return toRepoInfo(common)
}

const settingStyle = async ($: EngineInterface): Promise<string | null> => {
  const settings = await $.settings.read()
  const style = settings.outputStyle

  return typeof style === 'string' ? style : null
}

const styleForBand = (style: string | null) => (style === 'default' ? null : style)

async function reviewRoot($: EngineInterface, cwd: string): Promise<string> {
  const result = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel']).catch(() => undefined)
  return result?.exitCode === 0 && result.stdout.trim() ? result.stdout.trim() : cwd
}

async function reviewStates($: EngineInterface, tasks: readonly TrackedTask[]): Promise<Record<number, ReviewState>> {
  const remembered = new Map<number, string>()
  const values = await Promise.all(tasks.map(async task => {
    const root = `${await reviewRoot($, task.cwd)}/.pi/agent-review`
    const pendingFiles = await $.fs.list(`${root}/pending`).catch(() => [])
    const pending = [] as NonNullable<ReturnType<typeof parsePending>>[]
    for (const file of pendingFiles) {
      if (file.kind !== 'file') continue
      const match = file.name.match(/^(.+)\.(json|processing)$/)
      if (!match) continue
      const runId = match[1]!
      const parsed = parsePending(await $.fs.read(`${root}/pending/${file.name}`).catch(() => ''))
      if (parsed && parsed.runId === runId) pending.push(parsed)
      else if (match[2] === 'processing') pending.push({ runId, files: [] })
    }
    const current = pendingRecordFor(task, pending)
    const runId = task.runId ?? current?.runId
    if (!task.runId && runId) remembered.set(task.id, runId)
    let decision: unknown
    if (runId) {
      try { decision = JSON.parse(await $.fs.read(`${root}/decisions/${runId}.json`)) } catch { /* absent or malformed decision is opaque */ }
    }
    return [task.id, reviewState(current, decision)] as const
  }))
  if (remembered.size > 0) {
    await update($, handoff, state => ({
      ...state,
      tasks: state.tasks.map(task => remembered.has(task.id) ? { ...task, runId: remembered.get(task.id) } : task),
    }))
  }
  return Object.fromEntries(values)
}

// Every HEARTBEAT_INTERVAL_MS: write the liveness file (.alive: this process is alive, read by the pueue lifecycle
// and the worktrees pane), bump the tick so a band on screen redraws and refreshes its .drawn file, and re-read
// usage and git so the band does not depend on Bash calls or turn ends to stay current.
const startHeartbeat = async ($: EngineInterface) => {
  const tmp = await $.env.get('TMPDIR') ?? '/tmp'
  // A failed id lookup must not cost the session its start hooks: an empty id yields no heartbeat path.
  const path = heartbeatPath(tmp, await $.session.id().catch(() => ''))
  const beat = async () => {
    if (path) await $.fs.write(path, heartbeatBody(await $.clock.now(), await $.session.cwd()))
    await update($, tick, n => n + 1)
    const current = await $.session.usage()
    await update($, usage, () => measuredUsage(current.context, current.rateLimits))
    await refreshGit($)
  }
  if (path) await $.fs.write(path, heartbeatBody(await $.clock.now(), await $.session.cwd()))
  $.clock.every(HEARTBEAT_INTERVAL_MS, () => { void beat().catch(() => undefined) })
}

// The .drawn file tells statusline-command.sh the band is on screen, so the fallback stays silent only while it is.
// Written from the draw at most every DRAWN_MIN_GAP_MS (one small write per tick, not per keystroke); a failed
// write never costs the draw its band.
// The throttle reads the file's own time: a draw may not write $.state, and a module variable would not survive a
// reload or keep sessions apart.
const DRAWN_MIN_GAP_S = 5
const markDrawn = async ($: EngineInterface, sessionId: string, nowMs: number) => {
  const path = drawnPath(await $.env.get('TMPDIR') ?? '/tmp', sessionId)
  if (!path) return
  const nowS = Math.floor(nowMs / 1000)
  const last = Number.parseInt(String(await $.fs.read(path).catch(() => '')), 10)
  if (Number.isFinite(last) && nowS - last < DRAWN_MIN_GAP_S) return
  await $.fs.write(path, `${nowS}\n`).catch(() => undefined)
}

export const register: Register = on => {
  registerBlast(on)
  registerClear(on)
  registerHandoff(on)
  registerHistory(on)
  registerPane(on)
  registerWorktrees(on)
  registerDraftPrs(on)
  registerFocusPane(on)
  registerSafetyBlocks(on)
  registerLifecycle(on)
  registerGates(on)
  registerReviewPane(on)
  registerSendIt(on)
  registerReviewReply(on)
  // Last, so its Bash snapshot runs only for a call the guards above let through.
  registerReviewTouch(on)

  // The settings fallback only matters before the first prompt.compose names the style.
  let hasComposed = false
  let settingsStyle: Promise<string | null> | undefined

  on('session.start', async ($, e, next) => {
    captureSession(e.isInteractive)
    captureSpecSession(e.isInteractive)
    // A heartbeat failure must not cost the session its command registrations (F3).
    await startHeartbeat($).catch(() => undefined)
    // A settings read failure leaves send-it off for this session rather than failing the start.
    await refreshSendIt($).catch(() => false)
    await $.command.register({ name: 'pi', description: 'Open Pi hand-off controls, or kill/pause/resume/rm/hold Pi tasks', argumentHint: '[kill|pause|resume|rm|hold] [ids|all] | release', immediate: true })
    await $.command.register({ name: 'pi-history', description: 'Open Pi hand-off history' })
    await $.command.register({ name: 'worktrees', description: 'Open the worktrees and branches pane' })
    await $.command.register({ name: 'draft-prs', description: 'Open the draft PRs pane: open drafts, ready PRs and merges from the last 7 days' })
    await $.command.register({ name: BLOCKS_PANE.command, description: "Open the blocks pane: this session's bash-safety blocks, o marks ok, f marks false-positive" })
    await $.command.register({ name: 'gates', description: 'Open spec approvals and pending Pi reviews across worktrees' })
    await $.command.register({ name: 'diff-review', description: 'Review the worktree: one tab per unapproved file, with comments, questions and proposed patches' })
    await $.command.register({ name: 'send-it', description: 'Turn send-it mode on or off for this repo, or show its state', argumentHint: 'on|off|status' })
    const current = await $.session.usage()
    await Promise.all([
      update($, usage, () => measuredUsage(current.context, current.rateLimits)),
      refreshGit($),
    ])
    await lifecycleSessionStart($).catch(() => undefined)
    onSpecReadySessionStart($)
    // The review base is the snapshot at the session's start, so a failure here never costs the start.
    await ensureSessionBase($, await $.session.id().catch(() => ''), await $.session.cwd().catch(() => '')).catch(() => undefined)
    // One 60-second tick for the review queue: no-reply timeouts, and a retry for a queued Pi batch.
    startDelivery($)
    // Answers and agreed patches are noticed while the review pane is open; closed, the tick is a no-op.
    startReviewAnswers($)
    // The tool an agent answers a review batch with; a failure here costs only that tool.
    await registerReviewReplyTool($).catch(() => undefined)

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await update($, usage, () => measuredUsage(e.context, e.rateLimits))

    return next(e)
  })

  // The review pane lands and commits patches only between turns; turn.start/turn.complete are
  // the one pair that records this session's own turn in review-land's atom.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await setTurn($, true).catch(() => undefined)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await setTurn($, false).catch(() => undefined)
    await refreshGit($)
    // Notes never interrupt a running turn: the main loop's end is when this session's batches go in.
    let notesSent = false
    if (e.agentId === undefined) {
      const [worktree, sessionId] = await Promise.all([$.session.cwd().catch(() => ''), $.session.id().catch(() => '')])
      if (worktree !== '' && sessionId !== '') notesSent = await deliverOwn($, worktree, sessionId).catch(() => false)
    }

    const result = await next(e)
    // Last, once the engine has ended the turn. Notes just delivered get their turn first; the threshold fires again after it.
    if (!notesSent) await endOfTurn($, e)
    return result
  })

  on('tool.call', async ($, e, next) => {
    const { context } = await $.session.usage()
    const r = await next(e)

    // Not awaited: the band catches up on redraw, and the tool result must not wait on ~7 git calls.
    if (e.tool === 'Bash') void refreshGit($).catch(() => undefined)
    if ('deny' in r) return r

    return (async () => {
      // The root handoff belongs to the main session; subagents never get the nudge.
      if (e.agentId === undefined) {
        const nudge = handoffNudge(context.tokens, await read($, isHandoffNudged))
        if (nudge === 'reset') await update($, isHandoffNudged, () => false)
        if (nudge === 'notify') {
          await update($, isHandoffNudged, () => true)
          return { ...r, context: [...(r.context ?? []), HANDOFF_START] }
        }
      }
      const { statePath } = await resolveRepo($)
      const lastSavedMs = statePath
        ? await $.fs.stat(statePath).then(stat => stat.mtimeMs).catch(() => undefined)
        : undefined
      const filePath = 'file_path' in e && typeof e.file_path === 'string' ? e.file_path : undefined
      const check: SoftStopCheck = {
        tokens: context.tokens,
        tool: e.tool,
        filePath,
        command: e.tool === 'Bash' ? e.command : undefined,
        nowMs: await $.clock.now(),
        isNotified: await read($, isNotified),
        lastSavedMs,
      }
      const stop = softStop(check)

      if (stop.action === 'clear') {
        await update($, isNotified, () => false)
      } else if (stop.action === 'notify') {
        // Auto-clear owns the end-of-turn clear, so the directive shows only after its save failed.
        if (!(await autoClearFailed($).catch(() => false))) return r
        await update($, isNotified, () => true)

        return { ...r, context: [...(r.context ?? []), stop.text] }
      }

      return r
    })().catch(() => r)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const { context } = await $.session.usage()
    const denial = guardAgent(context.tokens, e.tool)

    return denial ? { deny: denial } : next(e)
  }).catch(($, e, next) => next.called ? next(e) : { deny: 'session-band guard failed' })

  // Claude's own compaction is held back while auto-clear can handle the session (see auto-clear.tsx).
  on('session.compact', ($, e, next) => onCompact($, e, () => next(e)) as never)

  on('prompt.compose', async ($, e, next) => {
    hasComposed = true
    await update($, outputStyle, () => e.outputStyle?.name ?? null)

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const [cwd, home, model, currentUsage, _tick, currentGit, capturedStyle, currentHandoff, currentProgress, nowMs] = await Promise.all([
      $.session.cwd(),
      $.env.get('HOME'),
      $.session.model(),
      read($, usage),
      // Read only so each heartbeat tick redraws the band, and the draw below rewrites the liveness file.
      read($, tick),
      read($, git),
      read($, outputStyle),
      read($, handoff),
      read($, progress),
      $.clock.now(),
    ])
    const currentReview = await reviewStates($, currentHandoff.tasks)
    // Mistake alerts are written by the PostToolUseFailure hook; the band shows only this session's open ones.
    const sessionId = await $.session.id().catch(() => '')
    await markDrawn($, sessionId, nowMs).catch(() => undefined)
    const alertsRaw = home ? await $.fs.read(`${home}/.claude/state/mistake-alerts.json`).catch(() => undefined) : undefined
    const openAlerts = openForSession(parseAlerts(typeof alertsRaw === 'string' ? alertsRaw : undefined), sessionId)
    // The block chip counts only this session's unjudged blocks; the pane lists them for marking.
    const pendingBlocks = pendingCount(await loadSessionBlocks($).catch(() => []))
    if (!hasComposed) settingsStyle ??= settingStyle($).catch(() => null)
    const style = styleForBand(capturedStyle ?? (hasComposed ? null : await settingsStyle))

    return drawBand($.ui.resolve(e), {
      dir: shortDir(cwd, home),
      model: shortModel(model),
      usage: currentUsage,
      git: currentGit,
      style,
      handoff: currentHandoff.available ? summarize(currentHandoff.tasks, currentProgress, currentReview, nowMs) ?? undefined : undefined,
      piQueue: currentHandoff.queue,
      width: e.props.bodyColumns,
      onPi: () => { void $.ui.open({ id: 'pi-handoff', title: 'Pi hand-off', focus: true }) },
      onWorktrees: () => { void $.ui.open({ id: 'worktrees', title: 'Worktrees', focus: true }) },
      onPiHistory: () => { void $.ui.open({ id: 'pi-history', title: 'Pi history', focus: true }) },
      onDraftPrs: () => { void $.ui.open({ id: 'draft-prs', title: 'Draft PRs', focus: true }) },
      onBlocks: () => { void $.ui.open({ id: BLOCKS_PANE.id, title: BLOCKS_PANE.title, focus: true }) },
      blocks: pendingBlocks,
      openAlerts,
    })
  })
}
